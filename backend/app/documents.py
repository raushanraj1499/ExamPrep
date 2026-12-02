import hashlib
import json
import logging
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import config, db, models
from .errors import AppError

log = logging.getLogger(__name__)
_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="index")


def get_document(document_id):
    with db.connection() as conn:
        row = conn.execute("SELECT * FROM documents WHERE id=?", (document_id,)).fetchone()
    if not row:
        raise AppError("document_not_found", "This document no longer exists.", 404)
    return dict(row)


def register(name, data, kind):
    if not data:
        raise AppError("empty_file", "This file is empty.")
    if len(data) > config.MAX_UPLOAD_BYTES:
        raise AppError("file_too_large", f"Each file must be smaller than {config.MAX_UPLOAD_BYTES // 1024 // 1024} MB.", 413)
    if kind == "pdf" and not data.lstrip().startswith(b"%PDF-"):
        raise AppError("invalid_pdf", "This file is not a valid PDF.")
    checksum = hashlib.sha256(data).hexdigest()
    document_id = db.uid()
    path = config.UPLOADS / f"{document_id}.{kind}"
    job_id = db.uid()
    with db.connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        duplicate = conn.execute("SELECT * FROM documents WHERE checksum=?", (checksum,)).fetchone()
        if duplicate:
            return {"document": db.document(duplicate), "duplicate": True}
        count = conn.execute("SELECT count(*) FROM documents").fetchone()[0]
        if count >= config.MAX_DOCUMENTS:
            raise AppError("library_full", f"Your library holds {config.MAX_DOCUMENTS} documents. Delete one to add another.")
        path.write_bytes(data)
        try:
            conn.execute("INSERT INTO documents(id,name,kind,checksum,path,size,status,created_at) VALUES (?,?,?,?,?,?,?,?)", (document_id, name[:180], kind, checksum, str(path), len(data), "queued", db.now()))
            conn.execute("INSERT INTO jobs(id,document_id,kind,status,created_at,updated_at) VALUES (?,?,?,?,?,?)", (job_id, document_id, "index", "queued", db.now(), db.now()))
        except Exception:
            path.unlink(missing_ok=True)
            raise
    _pool.submit(process, document_id, job_id)
    return {"document": db.document(get_document(document_id)), "duplicate": False, "job_id": job_id}


def progress(document_id, job_id, percent, message):
    with db.connection() as conn:
        if not conn.execute("SELECT 1 FROM documents WHERE id=?", (document_id,)).fetchone():
            raise AppError("document_not_found", "Document was deleted.", 404)
        conn.execute("UPDATE documents SET progress=?, message=?, status='processing' WHERE id=?", (percent, message, document_id))
        conn.execute("UPDATE jobs SET progress=?, message=?, status='running', updated_at=? WHERE id=?", (percent, message, db.now(), job_id))


def extract(doc):
    warnings = []
    if doc["kind"] == "pdf":
        import pymupdf
        try:
            with pymupdf.open(doc["path"]) as pdf:
                if pdf.needs_pass:
                    raise AppError("encrypted_pdf", "This PDF is password protected. Upload an unlocked copy.")
                if len(pdf) > config.MAX_PDF_PAGES:
                    raise AppError("page_limit", f"Please split this PDF into files of at most {config.MAX_PDF_PAGES} pages.")
                pages = []
                for number, page in enumerate(pdf, start=1):
                    text = page.get_text("text", sort=True).replace("\x00", "").strip()
                    pages.append((number, text))
                    if len(text) < 30:
                        warnings.append(f"Page {number} contains little or no readable text. Scans and diagrams need a text-based version.")
        except AppError:
            raise
        except Exception as exc:
            raise AppError("invalid_pdf", "This PDF could not be read. Try exporting a new, unlocked PDF.") from exc
    else:
        try:
            text = Path(doc["path"]).read_text(encoding="utf-8-sig").replace("\x00", "").strip()
        except UnicodeDecodeError as exc:
            raise AppError("text_encoding", "Please save text documents as UTF-8 and upload again.") from exc
        pages = [(1, text)]
    if not any(len(text.strip()) >= 20 for _, text in pages):
        raise AppError("no_readable_text", "No usable text was found. Upload a text-based PDF or paste your notes; scanned pages are not supported.")
    return pages, warnings


def process(document_id, job_id):
    try:
        doc = get_document(document_id)
        progress(document_id, job_id, 5, "Reading your document…")
        pages, warnings = extract(doc)
        progress(document_id, job_id, 15, "Loading the embedding model. First use downloads model files…")
        pieces = []
        for page, text in pages:
            for start, end, passage in models.chunk_page(text):
                pieces.append({"id": db.uid(), "page": page, "start": start, "end": end, "text": passage})
                if len(pieces) > 12000:
                    raise AppError("document_too_long", "This document has too much text. Split it into smaller files.")
        if not pieces:
            raise AppError("no_readable_text", "No usable passages could be extracted.")
        vectors = []
        for offset in range(0, len(pieces), 24):
            progress(document_id, job_id, 25 + int(65 * offset / len(pieces)), f"Indexing passages {offset + 1}–{min(offset + 24, len(pieces))} of {len(pieces)}…")
            vectors.extend(models.embed([item["text"] for item in pieces[offset:offset + 24]]))
        with db.connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if not conn.execute("SELECT 1 FROM documents WHERE id=?", (document_id,)).fetchone():
                return
            conn.execute("DELETE FROM chunks WHERE document_id=?", (document_id,))
            conn.execute("DELETE FROM pages WHERE document_id=?", (document_id,))
            conn.executemany("INSERT INTO pages VALUES (?,?,?)", [(document_id, number, text) for number, text in pages])
            for ordinal, (piece, vector) in enumerate(zip(pieces, vectors)):
                conn.execute("INSERT INTO chunks VALUES (?,?,?,?,?,?,?,?)", (piece["id"], document_id, piece["page"], ordinal, piece["start"], piece["end"], piece["text"], vector.tobytes()))
                conn.execute("INSERT INTO chunk_fts(chunk_id,text) VALUES (?,?)", (piece["id"], piece["text"]))
            conn.execute("UPDATE documents SET status='ready',progress=100,message='Ready to study',page_count=?,chunk_count=?,warnings=?,index_version=? WHERE id=?", (len(pages), len(pieces), db.dumps(warnings), config.INDEX_VERSION, document_id))
            conn.execute("UPDATE jobs SET status='completed', progress=100, message='Document indexed',updated_at=? WHERE id=?", (db.now(), job_id))
    except Exception as exc:
        error = exc if isinstance(exc, AppError) else AppError("processing_failed", "Processing failed. Retry, or upload a fresh copy of the document.")
        log.warning("Document processing failed (%s)", error.code)
        with db.connection() as conn:
            conn.execute("UPDATE documents SET status='failed',message=? WHERE id=?", (error.message, document_id))
            conn.execute("UPDATE jobs SET status='failed',message=?,error_code=?,updated_at=? WHERE id=?", (error.message, error.code, db.now(), job_id))


def retry(document_id):
    job_id = db.uid()
    with db.connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM documents WHERE id=?", (document_id,)).fetchone()
        if not row:
            raise AppError("document_not_found", "Document not found.", 404)
        if row["status"] in ("queued", "processing"):
            raise AppError("already_processing", "This document is already processing.", 409)
        if row["status"] == "ready":
            return {"document": db.document(row)}
        # Invalidate any cached content before rebuilding the index.
        conn.execute("DELETE FROM history WHERE id IN (SELECT history_id FROM history_documents WHERE document_id=?)", (document_id,))
        conn.execute("DELETE FROM jobs WHERE document_id=?", (document_id,))
        conn.execute("UPDATE documents SET status='queued',progress=0,message='Queued for processing' WHERE id=?", (document_id,))
        conn.execute("INSERT INTO jobs(id,document_id,kind,status,created_at,updated_at) VALUES (?,?,?,?,?,?)", (job_id, document_id, "index", "queued", db.now(), db.now()))
    _pool.submit(process, document_id, job_id)
    return {"job_id": job_id, "document": db.document(get_document(document_id))}


def delete(document_id):
    with db.connection() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT path FROM documents WHERE id=?", (document_id,)).fetchone()
        if not row:
            raise AppError("document_not_found", "Document not found.", 404)
        conn.execute("DELETE FROM history WHERE id IN (SELECT history_id FROM history_documents WHERE document_id=?)", (document_id,))
        conn.execute("DELETE FROM documents WHERE id=?", (document_id,))
    from .retrieval import invalidate
    invalidate(document_id)
    path = Path(row["path"]).resolve()
    if path.parent == config.UPLOADS.resolve():
        path.unlink(missing_ok=True)

