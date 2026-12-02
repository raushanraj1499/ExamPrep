import copy
import re
import threading
import time
from collections import OrderedDict

import numpy as np

from . import config, db, models
from .errors import AppError

_cache = OrderedDict()
_cache_lock = threading.Lock()


def invalidate(document_id):
    with _cache_lock:
        for key in list(_cache):
            if any(doc[0] == document_id for doc in key[2]):
                _cache.pop(key, None)


def selected_documents(ids):
    ids = list(dict.fromkeys(ids))
    if not ids:
        raise AppError("no_documents", "Select at least one ready document.")
    placeholders = ",".join("?" for _ in ids)
    with db.connection() as conn:
        docs = conn.execute(f"SELECT * FROM documents WHERE id IN ({placeholders})", ids).fetchall()
    if len(docs) != len(ids):
        raise AppError("document_not_found", "A selected document was deleted. Refresh your library.", 404)
    if any(row["status"] != "ready" or row["index_version"] != config.INDEX_VERSION for row in docs):
        raise AppError("documents_not_ready", "Wait for the selected documents to finish processing, or retry failed documents.", 409)
    return [dict(row) for row in docs]


def source(row):
    return {key: row[key] for key in ("id", "document_id", "name", "kind", "page", "ordinal", "start_offset", "end_offset", "text")}


def search(query, document_ids, mode="hybrid"):
    started = time.monotonic()
    docs = selected_documents(document_ids)
    ids = [doc["id"] for doc in docs]
    cache_key = (query, mode, tuple(sorted((doc["id"], doc["checksum"], doc["index_version"]) for doc in docs)))
    with _cache_lock:
        cached = _cache.get(cache_key)
        if cached and time.monotonic() - cached[0] < 30:
            return copy.deepcopy(cached[1])
    placeholders = ",".join("?" for _ in ids)
    with db.connection() as conn:
        rows = conn.execute(f"SELECT c.*,d.name,d.kind FROM chunks c JOIN documents d ON d.id=c.document_id WHERE c.document_id IN ({placeholders}) ORDER BY c.document_id,c.ordinal", ids).fetchall()
        keywords = []
        terms = list(dict.fromkeys(re.findall(r"\w+", query, flags=re.UNICODE)))[:32]
        if mode != "semantic" and terms:
            fts_query = " OR ".join('"' + word + '"' for word in terms)
            keywords = [row[0] for row in conn.execute(f"SELECT f.chunk_id FROM chunk_fts f JOIN chunks c ON c.id=f.chunk_id WHERE chunk_fts MATCH ? AND c.document_id IN ({placeholders}) ORDER BY bm25(chunk_fts) LIMIT 20", [fts_query, *ids])]
    lookup = {row["id"]: row for row in rows}
    semantic, cosine = [], {}
    if mode != "keyword" and rows:
        query_vector = models.embed([query])[0]
        matrix = np.stack([np.frombuffer(row["embedding"], dtype=np.float32) for row in rows])
        values = matrix @ query_vector
        order = np.argsort(-values)[:20]
        semantic = [rows[int(index)]["id"] for index in order]
        cosine = {row["id"]: float(values[index]) for index, row in enumerate(rows)}
    scores = {}
    for ranking in (semantic, keywords):
        for rank, chunk_id in enumerate(ranking, start=1):
            scores[chunk_id] = scores.get(chunk_id, 0) + 1 / (60 + rank)
    candidates = sorted(scores, key=scores.get, reverse=True)
    reranked = {}
    if mode != "keyword" and candidates:
        values = models.rerank(query, [lookup[item]["text"] for item in candidates])
        reranked = dict(zip(candidates, map(float, values)))
        candidates.sort(key=reranked.get, reverse=True)
    hits = []
    for chunk_id in candidates:
        row = lookup[chunk_id]
        # Suppress redundant overlapping windows from the same page.
        if any(hit["document_id"] == row["document_id"] and hit["page"] == row["page"] and
               max(0, min(hit["end_offset"], row["end_offset"]) - max(hit["start_offset"], row["start_offset"])) /
               max(1, min(hit["end_offset"] - hit["start_offset"], row["end_offset"] - row["start_offset"])) > .6 for hit in hits):
            continue
        hit = source(row)
        hit.update({"semantic_score": cosine.get(chunk_id), "rerank_score": reranked.get(chunk_id)})
        hits.append(hit)
        if len(hits) == 5:
            break
    # Detect deletion or reindex while CPU work was running.
    selected_documents(ids)
    result = {"query": query, "mode": mode, "sources": hits, "elapsed_ms": round((time.monotonic() - started) * 1000), "calibrated": config.RERANK_MIN_SCORE is not None}
    with _cache_lock:
        _cache[cache_key] = (time.monotonic(), copy.deepcopy(result))
        _cache.move_to_end(cache_key)
        while len(_cache) > 32:
            _cache.popitem(last=False)
    return result
