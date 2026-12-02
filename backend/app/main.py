import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import answers, config, db, documents, models, provider, retrieval, summaries
from .errors import AppError
from .schemas import AnswerRequest, NoteRequest, SearchRequest, StrictModel


@asynccontextmanager
async def lifespan(app):
    db.initialize()
    yield


app = FastAPI(title="ExamPrep", version="1.0.0", lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "[::1]", "testserver"])
app.add_middleware(CORSMiddleware, allow_origins=["http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:8000", "http://localhost:8000"], allow_methods=["GET", "POST", "DELETE"], allow_headers=["Content-Type"])


@app.exception_handler(AppError)
async def app_error(request, exc):
    headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after else None
    return JSONResponse(status_code=exc.status, content={"error": {"code": exc.code, "message": exc.message, "retry_after": exc.retry_after}}, headers=headers)


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    return JSONResponse(status_code=422, content={"error": {"code": "invalid_input", "message": "Check your input: enter a question and select at least one ready document, or verify the upload fields."}})


@app.exception_handler(Exception)
async def unexpected_error(request, exc):
    # Never log request bodies, provider responses, or credentials.
    logging.getLogger(__name__).error("Request failed: %s", type(exc).__name__)
    return JSONResponse(status_code=500, content={"error": {"code": "internal_error", "message": "The request could not be completed. Please retry; your saved documents are retained."}})


@app.get("/api/health")
def health():
    return {"status": "ok", "provider": "Groq", "model": config.GROQ_MODEL, "provider_configured": provider.configured(), "provider_state": provider.state, "models": models.state, "retrieval_calibrated": config.RERANK_MIN_SCORE is not None, "limits": {"documents": config.MAX_DOCUMENTS, "upload_mb": config.MAX_UPLOAD_BYTES // 1024 // 1024, "pdf_pages": config.MAX_PDF_PAGES}}


class ConnectionResult(StrictModel):
    ok: bool


@app.post("/api/provider/check")
def provider_check():
    provider.generate("Return ok=true. This is a connection check.", {"check": True}, ConnectionResult)
    return {"ok": True, "model": config.GROQ_MODEL, "message": "Groq is connected and structured responses are available."}


@app.get("/api/documents")
def list_documents():
    with db.connection() as conn:
        rows = conn.execute("SELECT * FROM documents ORDER BY created_at DESC").fetchall()
    return {"documents": [db.document(row) for row in rows]}


@app.post("/api/documents", status_code=202)
def upload(file: UploadFile = File(...)):
    name = Path((file.filename or "document").replace("\\", "/")).name
    suffix = Path(name).suffix.lower()
    if suffix not in (".pdf", ".txt", ".md", ".markdown"):
        raise AppError("unsupported_file", "Upload a PDF, TXT, or Markdown file.")
    try:
        data = file.file.read(config.MAX_UPLOAD_BYTES + 1)
    finally:
        file.file.close()
    return documents.register(name, data, "pdf" if suffix == ".pdf" else "md" if suffix in (".md", ".markdown") else "txt")


@app.post("/api/notes", status_code=202)
def create_note(body: NoteRequest):
    if not body.text.strip() or not body.title.strip():
        raise AppError("empty_note", "Add a title and some note text.")
    title = Path(body.title.strip().replace("\\", "/")).name
    if not title.endswith(".txt"):
        title += ".txt"
    return documents.register(title, body.text.strip().encode("utf-8"), "txt")


@app.post("/api/documents/{document_id}/retry", status_code=202)
def retry_document(document_id: str):
    return documents.retry(document_id)


@app.delete("/api/documents/{document_id}")
def delete_document(document_id: str):
    documents.delete(document_id)
    return {"deleted": True}


@app.get("/api/documents/{document_id}/file")
def document_file(document_id: str):
    doc = documents.get_document(document_id)
    if not Path(doc["path"]).is_file():
        raise AppError("file_not_found", "The original file is missing from local storage.", 404)
    return FileResponse(doc["path"], media_type="application/pdf" if doc["kind"] == "pdf" else "text/plain; charset=utf-8", filename=doc["name"], content_disposition_type="inline", headers={"X-Content-Type-Options": "nosniff"})


@app.get("/api/documents/{document_id}/pages/{page_number}")
def page_text(document_id: str, page_number: int):
    doc = documents.get_document(document_id)
    with db.connection() as conn:
        row = conn.execute("SELECT text FROM pages WHERE document_id=? AND number=?", (document_id, page_number)).fetchone()
    if not row:
        raise AppError("page_not_found", "This page has not been indexed.", 404)
    return {"document_id": document_id, "name": doc["name"], "kind": doc["kind"], "page": page_number, "text": row["text"], "page_count": doc["page_count"]}


@app.post("/api/search")
def search(body: SearchRequest):
    return retrieval.search(body.query, body.document_ids, body.mode)


@app.post("/api/answers")
def answer(body: AnswerRequest):
    return answers.answer(body.question, body.document_ids)


@app.post("/api/documents/{document_id}/summary", status_code=202)
def summary(document_id: str):
    return summaries.start(document_id)


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    result = summaries.get_job(job_id)
    result.pop("payload", None)
    return result


@app.post("/api/jobs/{job_id}/resume", status_code=202)
def resume_job(job_id: str):
    return summaries.resume(job_id)


@app.get("/api/history")
def history():
    with db.connection() as conn:
        rows = conn.execute("SELECT * FROM history ORDER BY created_at DESC LIMIT 50").fetchall()
        output = []
        import json
        for row in rows:
            ids = [item[0] for item in conn.execute("SELECT document_id FROM history_documents WHERE history_id=?", (row["id"],))]
            output.append({"id": row["id"], "question": row["question"], "created_at": row["created_at"], "document_ids": ids, "result": json.loads(row["result"])})
    return {"history": output}


@app.get("/api/{unmatched:path}")
def unknown_api(unmatched: str):
    raise AppError("not_found", "API endpoint not found.", 404)


dist = config.ROOT / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=str(dist), html=True), name="frontend")
else:
    @app.get("/")
    def welcome():
        return {"message": "ExamPrep API is running. Start the React app with npm run dev in frontend, or build it with npm run build and restart this server.", "docs": "/docs"}
