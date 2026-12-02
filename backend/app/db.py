import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4

from .config import DB_PATH, INDEX_VERSION


def now():
    return datetime.now(timezone.utc).isoformat()


def uid():
    return uuid4().hex


def dumps(value):
    return json.dumps(value, ensure_ascii=False)


@contextmanager
def connection():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=30000")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def initialize():
    with connection() as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
            checksum TEXT NOT NULL UNIQUE, path TEXT NOT NULL, size INTEGER NOT NULL,
            status TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0,
            message TEXT NOT NULL DEFAULT '', page_count INTEGER NOT NULL DEFAULT 0,
            chunk_count INTEGER NOT NULL DEFAULT 0, warnings TEXT NOT NULL DEFAULT '[]',
            index_version TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pages (
            document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
            number INTEGER NOT NULL, text TEXT NOT NULL,
            PRIMARY KEY(document_id, number)
        );
        CREATE TABLE IF NOT EXISTS chunks (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            page INTEGER NOT NULL, ordinal INTEGER NOT NULL,
            start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL,
            text TEXT NOT NULL, embedding BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS chunks_document ON chunks(document_id, ordinal);
        CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(
            chunk_id UNINDEXED, text, tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS chunks_delete AFTER DELETE ON chunks BEGIN
            DELETE FROM chunk_fts WHERE chunk_id=old.id;
        END;
        CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            kind TEXT NOT NULL, status TEXT NOT NULL, progress INTEGER NOT NULL DEFAULT 0,
            message TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}',
            result TEXT, error_code TEXT, retry_at TEXT, version TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS history (
            id TEXT PRIMARY KEY, cache_key TEXT NOT NULL UNIQUE,
            question TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS history_documents (
            history_id TEXT REFERENCES history(id) ON DELETE CASCADE,
            document_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
            PRIMARY KEY(history_id, document_id)
        );
        """)
        conn.execute("UPDATE jobs SET status='paused', message='Interrupted by restart. Resume to continue.', updated_at=? WHERE status IN ('running','queued')", (now(),))
        conn.execute("UPDATE documents SET status='failed', message='Processing was interrupted. Retry to continue.' WHERE status IN ('processing','queued')")
        conn.execute("UPDATE documents SET status='failed', message='Index format changed. Retry to rebuild.' WHERE status='ready' AND index_version != ?", (INDEX_VERSION,))


def document(row):
    value = dict(row)
    value.pop("path", None)
    value["warnings"] = json.loads(value["warnings"])
    return value


def job(row, include_payload=False):
    value = dict(row)
    value["result"] = json.loads(value["result"]) if value["result"] else None
    if include_payload:
        value["payload"] = json.loads(value["payload"])
    else:
        value.pop("payload", None)
    return value

