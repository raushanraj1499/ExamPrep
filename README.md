# ExamPrep

A personal study workspace built with **React + JavaScript + FastAPI**. Upload notes, search by meaning, ask Groq for answers grounded in your sources, and create complete-document summaries with clickable references.

## Start on Windows

Dependencies and the frontend build have been prepared in this workspace. Add your Groq key to **`backend/.env`**:

```dotenv
GROQ_API_KEY=your_actual_key
GROQ_MODEL=openai/gpt-oss-20b
```

Keep the key in the backend file. Do not add it to React, commit it, or paste it into the application UI. Keep your Groq account on its Free plan; the app does not control your provider's billing settings.

From this project directory, start the app:

```powershell
.\start.ps1
```

Open **http://127.0.0.1:8000**. Keep the terminal open while using the app. Press **Ctrl+C** to stop it. If your PowerShell policy blocks local scripts, run `powershell -ExecutionPolicy Bypass -File .\start.ps1` for this invocation only.

In **Settings & connection**, click **Check connection**. This makes one small Groq request. Adding or changing the API key is picked up on the next request; changing `GROQ_MODEL` or other settings requires restarting the backend.

### Fresh setup

Install Python **3.11–3.13** and Node.js **22.12+** (or a supported newer LTS). This workspace was prepared with Python 3.13 and Node 24. Then:

```powershell
.\setup.ps1 -DownloadModels
.\start.ps1
```

`setup.ps1` creates a Python virtual environment, installs dependencies, creates a blank `.env` only if one does not exist, and builds React. The optional `-DownloadModels` downloads both CPU retrieval models in advance. Without it, models download on first use.

The Windows/Python 3.13 dependency snapshot is `backend/requirements-lock.txt`; other Python versions use `backend/requirements.txt`. The frontend uses `frontend/package-lock.json`.

### Development

Run these in two terminals from the project root:

```powershell
# Terminal 1
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

```powershell
# Terminal 2
cd frontend
npm run dev
```

Open **http://127.0.0.1:5173**. Vite proxies `/api` to FastAPI. React components use `.jsx`; API and configuration modules use `.js`. There is no TypeScript.

To update the built app after frontend edits, run `npm run build` inside `frontend`, then restart `start.ps1`.

Run `npm run format` inside `frontend` to format the JavaScript, JSX, and CSS source with Prettier.

## Features

- Library for PDF, TXT, Markdown, and pasted notes; duplicate detection, background indexing, progress, retry, delete, and extraction warnings.
- Semantic, keyword, and hybrid retrieval scoped to selected documents.
- Hybrid retrieval combines cosine search and SQLite FTS5 with reciprocal rank fusion and CPU cross-encoder reranking.
- Notes-only answers: citations, quoted-evidence checks, a separate Groq verification pass, partial answers, conflict reporting, clarification, and abstention.
- PDF page/text reader. Highlighted text is the exact indexed passage; original PDFs open at the cited page.
- Full-document summaries process every extracted chunk. Intermediate summaries are verified, checkpointed, and combined into an overview. Detailed sections remain available; export as Markdown.
- Summary jobs pause on provider failures or quota limits and resume from saved work.
- History and cached answers are stored locally. Removing a document also removes history and summaries that depend on it.
- Search remains available when Groq is offline, unconfigured, or rate-limited. Initial retrieval-model downloads need internet.

## Architecture

```text
React / JavaScript
       |
       v
FastAPI ---- SQLite + uploads (local)
  |  |
  |  +-- PyMuPDF -> page text -> token-aware chunks -> embeddings
  |  +-- FTS5 + cosine -> fusion -> cross-encoder -> top passages
  |
  +-- Groq -> structured draft -> exact-quote checks -> verifier -> cited answer
  +-- Persisted summary worker -> verified sections -> bounded overview -> export
```

| Path | Responsibility |
| --- | --- |
| `frontend/src/App.jsx` | Study, library, summaries, history, and settings screens |
| `frontend/src/components.jsx` | Upload dialog, source reader, citations, reusable UI |
| `frontend/src/api.js` | Backend requests and upload progress |
| `backend/app/main.py` | HTTP routes, error handling, local frontend serving |
| `backend/app/documents.py` | Extraction, indexing, lifecycle, background worker |
| `backend/app/retrieval.py` | Document-scoped keyword, semantic, and hybrid search |
| `backend/app/answers.py` | Grounding, verification, citations, answer caching |
| `backend/app/provider.py` | Groq credentials, strict schemas, request priority, cooldowns |
| `backend/app/summaries.py` | Persisted, resumable full-document summarization |
| `backend/app/db.py` | SQLite schema and transactions |
| `backend/app/models.py` | CPU model loading, embeddings, chunk offsets, reranking |

Interactive provider calls have priority over background summary calls waiting in the shared queue. A running provider request is not preempted. Each supported answer normally takes two Groq calls; every summary section may also take a generation and verification call. Summary combination requires additional calls. Long PDFs may exhaust the free quota and require multiple sessions.

The UI first fetches passages, then asks for an answer so evidence remains visible if generation fails. Generated answer text is displayed only after validation finishes; there is no unverified token streaming.

Retrieval results are cached in memory for 30 seconds (up to 32 queries), so answering immediately after a search does not repeat the CPU retrieval work. Document selection and index versions are part of that cache key; selected documents are checked before reuse.

### Persistence and recovery

Files, database, and downloaded models live in **`backend/data/`**, which is ignored by Git. Back up that folder to preserve your library. Because this workspace is under OneDrive, your operating system may sync it according to your OneDrive settings; local storage does not disable that sync.

Use one backend process (`--workers 1`, the default). SQLite uses WAL and foreign keys. Indexing commits atomically; incomplete indexes are never searched. On restart, interrupted uploads require Retry and interrupted summaries show Resume. Changes to the chunking/model index version require reindexing. Summary jobs retain their generation version; start a new summary after changing the configured model.

### Evidence handling

Similarity and reranker scores are rankings, **not confidence probabilities**. The default does not use an invented similarity cutoff. A structured evidence-coverage assessment and a separate verifier decide whether claims are supported. Only claims with source IDs and exact normalized quotations from retrieved passages survive the local validation step. Verification can still make mistakes; inspect source passages for important claims.

`RERANK_MIN_SCORE` is optional and unset by default. Set it only after manually evaluating supported, related-but-insufficient, and unrelated questions against your notes. The application does not claim calibrated accuracy or a measured benchmark result.

Question answering retrieves up to five passages; an answer may be incomplete if the needed evidence is elsewhere. A whole-document summary instead processes all readable passages. Unreadable pages and sections producing no verified claims are explicitly reported.

## API

Interactive OpenAPI documentation: **http://127.0.0.1:8000/docs**.

| Method / route | Use |
| --- | --- |
| `GET /api/health` | Configuration and model/provider status; never secrets |
| `POST /api/provider/check` | Minimal Groq connection check |
| `GET /api/documents` | Library and processing status |
| `POST /api/documents` | Multipart upload with field `file` |
| `POST /api/notes` | JSON `{title, text}` |
| `POST /api/documents/{id}/retry` | Retry interrupted/failed indexing |
| `DELETE /api/documents/{id}` | Delete document and dependent content |
| `GET /api/documents/{id}/file` | Original file |
| `GET /api/documents/{id}/pages/{page}` | Extracted page text |
| `POST /api/search` | `{query, document_ids, mode}` |
| `POST /api/answers` | `{question, document_ids}` |
| `POST /api/documents/{id}/summary` | Start or retrieve an existing summary job |
| `GET /api/jobs/{id}` | Job progress, pause reason, or completed result |
| `POST /api/jobs/{id}/resume` | Resume a paused summary |
| `GET /api/history` | Last 50 saved answers |

An explicit nonempty `document_ids` list is required for search and answers. Modes are `semantic`, `keyword`, and `hybrid`. Answer statuses are `answered`, `partial`, `not_found`, `needs_clarification`, and `conflicting_sources`. Operational failures are separate `{error: {code, message, retry_after}}` responses.

## Manual feature testing

Feature testing is intentionally left to you as requested; no automated feature suite or fabricated evaluation results are included. See **`MANUAL_TESTING.md`** for a practical walkthrough. The supplied files in `samples/` are optional study documents, not preloaded content.

## Troubleshooting

- **No Groq key:** add it to `backend/.env`, then check the connection in Settings. Do not quote the placeholder itself or prefix the key with `Bearer`.
- **Invalid key/model:** check Groq's account model permissions and `GROQ_MODEL`. A replacement model must support strict structured JSON output. There is no automatic paid fallback.
- **429 / quota reached:** wait for the displayed cooldown. Resume summaries from their saved progress. Daily quota limits may require waiting longer than a minute.
- **First upload is slow:** CPU model files are downloading. Keep the backend running and connected to the internet. You can pre-download with `backend/.venv/Scripts/python.exe backend/download_models.py`.
- **Model download fails:** check internet/proxy access to Hugging Face, then retry. No model files are needed for ordinary keyword lookup once a document has been indexed.
- **Scanned or encrypted PDF:** OCR is not included. Upload an unlocked, text-based PDF or paste its text.
- **Backend offline:** start `start.ps1`; if port 8000 is busy, stop the earlier instance or use `start.ps1 -Port 8001` and open that port. Development Vite expects 8000.
- **Library limit:** delete an unneeded document, or adjust `MAX_DOCUMENTS` in `.env` and restart (the default UI/API selection cap is 10).
- **Incomplete generation:** use a narrower question. If you change the completion-token budget, keep free-tier token limits in mind.

## Boundaries

This is a local, single-user app. It intentionally has no public deployment, login, external web search, OCR, or diagram understanding. Do not expose its unauthenticated API to the internet. Runtime generation requires internet and sends selected text to Groq. No local large language model or GPU is required.

Search configuration, chunk boundaries, and prompts are explicit in code so the project can be explained and extended without a framework hiding the RAG pipeline.

