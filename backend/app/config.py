import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
EXTERNAL_GROQ_KEY = os.environ.get("GROQ_API_KEY")
load_dotenv(BACKEND / ".env")
DATA = BACKEND / "data"
UPLOADS = DATA / "uploads"
MODELS = DATA / "models"
DB_PATH = DATA / "examprep.sqlite3"
EMBEDDING_MODEL = "sentence-transformers/all-MiniLM-L6-v2"
RERANK_MODEL = "cross-encoder/ms-marco-MiniLM-L6-v2"
INDEX_VERSION = f"{EMBEDDING_MODEL}:sentence-offset-220-40:v1"
PROMPT_VERSION = "grounded-claims-v1"
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
MAX_DOCUMENTS = int(os.getenv("MAX_DOCUMENTS", "10"))
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "20")) * 1024 * 1024
MAX_PDF_PAGES = int(os.getenv("MAX_PDF_PAGES", "200"))
MAX_COMPLETION = int(os.getenv("GROQ_MAX_COMPLETION_TOKENS", "1800"))
GROQ_TIMEOUT = float(os.getenv("GROQ_TIMEOUT_SECONDS", "60"))
_cutoff = os.getenv("RERANK_MIN_SCORE", "").strip()
RERANK_MIN_SCORE = float(_cutoff) if _cutoff else None

for directory in (DATA, UPLOADS, MODELS):
    directory.mkdir(parents=True, exist_ok=True)

