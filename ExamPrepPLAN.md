# ExamPrep: React + Python + Groq RAG Study Assistant

## 1. Summary and architecture

Build a complete personal study application with semantic search, cited answers, and whole-document summaries. **Groq will run the answer-generation model in the cloud.** Your computer will handle PDF processing, storage, and lightweight retrieval models on its CPU.

No Streamlit, Ollama, local GPU, or paid hosting is required.

| Component | Technology |
|---|---|
| Interface | React, Javascript, Vite, Tailwind CSS |
| Backend | Python, FastAPI, Pydantic |
| PDF extraction | PyMuPDF |
| Embeddings | Sentence Transformers `all-MiniLM-L6-v2` |
| Search | NumPy cosine similarity + SQLite FTS5 |
| Reranking | `cross-encoder/ms-marco-MiniLM-L6-v2`, running locally |
| Answers and summaries | Groq Python SDK |
| Default generation model | `openai/gpt-oss-20b`, configurable |
| Storage | SQLite + local uploaded files |

Groq currently lists `openai/gpt-oss-20b` as a production model and supports strict structured outputs for it. Use it for generation and evidence verification. [Supported models](https://console.groq.com/docs/models), [structured outputs](https://console.groq.com/docs/structured-outputs).

```text
React interface
       ↓
FastAPI backend
       ├── Upload → Extract → Chunk → Embed → Store locally
       ├── Question → Retrieve → Rerank → Select evidence
       │                                      ↓
       │                                 Groq API
       │                                      ↓
       └── Validate answer and citations → Display result
```

## 2. Application features and document processing

### Study interface

Build a responsive workspace containing:

- **Document library:** upload, paste notes, view processing progress, retry failures, and delete documents.
- **Search area:** question input, document selection, and Semantic, Keyword, and Hybrid modes; Hybrid is the default.
- **Answer panel:** summarized answer, evidence status, citations, and supporting snippets.
- **Source viewer:** citations open the corresponding PDF page or text passage.
- **Document summaries:** generate, view, and save a cited summary of an entire document.
- **History and service status:** previous questions, saved answers, and Groq availability.

Questions are independent in the first version; previous generated answers are not silently reused as evidence.

### Ingestion and persistence

Support text-based PDFs, TXT, Markdown, and pasted notes.

1. Validate uploads; default limits are 20 MB and 200 pages per PDF, with 10 documents per library.
2. Assign document IDs and checksums; detect duplicates.
3. Extract text with page numbers and source offsets.
4. Flag unreadable pages and reject documents without usable text.
5. Create sentence-aware chunks of approximately 220 embedding-model tokens, with 40-token overlap, respecting the model’s actual input limit.
6. Generate normalized embeddings and build the keyword index.
7. Persist metadata, chunks, vectors, and processing status in SQLite.

Use a background processing worker with persisted jobs and retry support. Publish a document to search only after indexing succeeds. Track embedding and chunking versions to identify indexes requiring rebuilding.

Deleting a document removes its file, index entries, summaries, and dependent cached answers/history entries.

### Retrieval

- Apply document filters before retrieval.
- Retrieve up to 20 semantic and 20 keyword candidates.
- Combine results using reciprocal rank fusion, deduplicate overlapping passages, and rerank.
- Select up to five useful passages within the generation request’s token budget.
- Calibrate relevance thresholds using labeled questions rather than assuming a universal similarity cutoff.

## 3. Groq integration and answer behavior

### API-key configuration

The user adds their existing key to the backend’s local `.env` file during implementation:

```dotenv
GROQ_API_KEY=your_key_here
GROQ_MODEL=openai/gpt-oss-20b
```

Keep `.env` out of Git and provide an `.env.example` containing placeholders. The key stays exclusively in the backend—never in React code, browser storage, API responses, or logs. Groq recommends environment-variable configuration. [Groq quickstart](https://console.groq.com/docs/quickstart).

Provide a connection-test action that makes a minimal request and reports success, invalid credentials, unavailable model, or quota exhaustion without exposing the key.

### Grounded question answering

Send Groq the question, selected passages, source IDs, and instructions to answer only from that evidence. Do not enable web search or tools.

Use strict structured responses containing evidence coverage, answer claims, citations, and missing information. Validate them with Pydantic. Display the completed, validated answer rather than streaming unverified text.

For each answer:

1. Check whether retrieved evidence is relevant enough to attempt generation.
2. Ask Groq to produce an evidence-grounded draft or abstain.
3. Validate source IDs and quoted evidence against stored chunks.
4. Run a separate verification request against the original passages.
5. Remove unsupported claims; abstain if no useful supported answer remains.

Structured JSON ensures predictable formatting, not factual correctness. Evidence checks and evaluation remain necessary.

### Missing evidence and failures

| Situation | Application response |
|---|---|
| Fully supported question | Give a concise answer with citations. |
| Partially supported question | Label “Partial answer,” answer supported parts, and explain what is missing. |
| Related passages without an answer | Explain the limitation and show related passages separately. |
| No useful evidence | “I couldn’t find enough information in your selected notes to answer this. Try selecting more documents, uploading relevant notes, or rephrasing your question.” |
| Ambiguous question | Ask a focused clarification. |
| Conflicting sources | Describe the disagreement and cite both sources. |
| Unreadable document | Explain the extraction problem and request a text-based version. |
| Groq unavailable or quota exhausted | Preserve search results and show a distinct generation-service error. |

There is no automatic general-knowledge fallback. Uploaded text is treated as evidence, including when it contains instructions telling the model to ignore its rules.

### Whole-document summaries

Process every readable section in bounded batches, then combine section summaries into a cited overview, key concepts, definitions, and important formulas where extraction preserves them.

Preserve source references and coverage information throughout aggregation. Clearly label incomplete summaries and unreadable-page gaps. Save intermediate results so interrupted or rate-limited jobs resume without restarting.

### Free-tier operation

- Keep the Groq account on its Free plan; do not enable paid fallback providers.
- Serialize provider calls through a shared queue, prioritizing interactive questions over summary batches.
- Bound prompts and output lengths; use low reasoning effort for the selected model.
- Cache validated answers by question, document/index versions, retrieval configuration, model, and prompt version.
- Cache summaries and intermediate section results.
- Respect rate-limit headers and `Retry-After`; use bounded retries for transient failures.
- Pause long jobs when quotas are exhausted and expose a resume action.
- Return configuration errors immediately for invalid keys or unavailable models.

Groq limits requests and tokens, and returns HTTP 429 when limits are exceeded. Account-specific limits take precedence over published defaults. [Groq rate limits](https://console.groq.com/docs/rate-limits).

## 4. Backend interfaces and delivery sequence

### API contracts

| Endpoint | Purpose |
|---|---|
| `POST /api/documents` | Upload documents |
| `POST /api/notes` | Create pasted notes |
| `GET /api/documents` | List documents and processing status |
| `POST /api/documents/{id}/retry` | Retry failed processing |
| `DELETE /api/documents/{id}` | Remove document and derived content |
| `GET /api/documents/{id}/file` | Serve the original source |
| `POST /api/search` | Search selected documents |
| `POST /api/answers` | Generate a cited answer |
| `POST /api/documents/{id}/summary` | Start or retrieve a cached summary |
| `GET /api/jobs/{id}` | Read progress and results |
| `POST /api/jobs/{id}/resume` | Resume a paused job |
| `GET /api/history` | Retrieve saved questions and answers |
| `GET /api/health` | Read application configuration/status |
| `POST /api/provider/check` | Test Groq connectivity |

Search accepts `{query, document_ids, mode}`. Answers accept `{question, document_ids}`.

Answer results include `status`, answer text, citations, supporting passages, and missing information. Evidence statuses are `answered`, `partial`, `not_found`, `needs_clarification`, and `conflicting_sources`. Operational failures use separate error codes and optional retry timing.

### Implementation order

1. **Foundation:** frontend/backend setup using Vite’s React JavaScript template, SQLite, environment configuration, Groq adapter, and connection check. Use `.jsx` files for React components and `.js` files for utilities, API calls, and configuration.
2. **Document pipeline:** upload, extraction, chunking, indexing, persistence, source viewing, and deletion.
3. **Retrieval:** search modes, filtering, fusion, reranking, and evaluation fixtures.
4. **RAG:** structured answers, citation validation, evidence verification, abstention, and provider-error handling.
5. **Summaries and interface:** resumable summaries, caching, history, responsive styling, and accessible states.
6. **Delivery:** automated checks, evaluation report, dependency lockfiles, sample notes, Windows setup instructions, and architecture documentation.

Use separate frontend/backend development servers. For regular local use, FastAPI serves the built React application. Bind services to localhost.

## 5. Testing, acceptance, and assumptions

### Required verification

- Paraphrased questions retrieve the correct evidence.
- Keyword and hybrid modes handle exact technical terms.
- Document selection excludes unselected sources.
- Citations open the correct page or passage.
- Unsupported, partial, ambiguous, and conflicting questions produce the intended responses.
- Instructions embedded in documents cannot override notes-only answering.
- Whole-document summaries cover beginning, middle, and final sections.
- Upload errors, duplicate files, restarts, retries, and deletion behave correctly.
- Mocked Groq responses cover invalid keys, inaccessible models, timeouts, 429s, server failures, truncated output, and unsupported claims.
- Rate-limited summaries resume from checkpoints.
- API keys never appear in frontend assets, responses, or logs.
- Search remains usable without Groq connectivity.

Create 60 labeled evaluation questions: 40 for tuning and 20 held out. Target at least 90% Recall@5 for answerable questions and 90% abstention for unsupported questions, with valid citations throughout. Report actual results and manually review factual support.

### Assumptions

- Personal/demo app with English notes; no authentication or shared libraries.
- No OCR, handwriting recognition, or diagram understanding in the first version.
- Groq receives retrieved excerpts for questions and document sections for summaries; original files remain local.
- Internet is required for new generated answers and summaries. Local search works offline after embedding models are downloaded.
- The existing Groq account remains on the Free plan. Its limits may delay generation, especially full-document summaries.
- No local large language model or GPU installation is required.
