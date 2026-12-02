import threading

import numpy as np

from .config import EMBEDDING_MODEL, MODELS, RERANK_MODEL
from .errors import AppError

_lock = threading.RLock()
_encoder = None
_reranker = None
state = {"embedding": "not_loaded", "reranker": "not_loaded"}


def load_cached(factory, name):
    # Prefer the completed local cache, avoiding network checks on each app restart.
    try:
        return factory(name, device="cpu", cache_folder=str(MODELS), local_files_only=True)
    except (OSError, ValueError):
        return factory(name, device="cpu", cache_folder=str(MODELS))


def encoder():
    global _encoder
    with _lock:
        if _encoder is None:
            state["embedding"] = "loading"
            try:
                from sentence_transformers import SentenceTransformer
                _encoder = load_cached(SentenceTransformer, EMBEDDING_MODEL)
                state["embedding"] = "ready"
            except Exception as exc:
                state["embedding"] = "error"
                raise AppError("model_unavailable", "The embedding model could not load. On first use, connect to the internet so its files can download, then retry.", 503) from exc
        return _encoder


def embed(texts):
    with _lock:
        return np.asarray(encoder().encode(texts, normalize_embeddings=True, show_progress_bar=False, batch_size=24), dtype=np.float32)


def reranker():
    global _reranker
    with _lock:
        if _reranker is None:
            state["reranker"] = "loading"
            try:
                from sentence_transformers import CrossEncoder
                _reranker = load_cached(CrossEncoder, RERANK_MODEL)
                state["reranker"] = "ready"
            except Exception as exc:
                state["reranker"] = "error"
                raise AppError("model_unavailable", "The reranking model could not load. Connect to the internet for its initial download, then retry. Keyword search is still available.", 503) from exc
        return _reranker


def rerank(query, passages):
    with _lock:
        return np.asarray(reranker().predict([(query, text) for text in passages], show_progress_bar=False), dtype=float).reshape(-1)


def chunk_page(text):
    """Keep exact character offsets; prefer sentence ends without truncating embeddings."""
    with _lock:
        tokenizer = encoder().tokenizer
        encoded = tokenizer(text, add_special_tokens=False, return_offsets_mapping=True, truncation=False)
        limit = min(220, encoder().max_seq_length - 2)
    offsets = encoded["offset_mapping"]
    start = 0
    while start < len(offsets):
        stop = min(start + limit, len(offsets))
        if stop < len(offsets):
            # End in the last third of the window when punctuation is available.
            for cursor in range(stop - 1, start + int(limit * .65), -1):
                left, right = offsets[cursor]
                if text[left:right].rstrip().endswith((".", "!", "?")):
                    stop = cursor + 1
                    break
        left, right = offsets[start][0], offsets[stop - 1][1]
        if text[left:right].strip():
            yield left, right, text[left:right]
        if stop >= len(offsets):
            break
        start = max(start + 1, stop - 40)
