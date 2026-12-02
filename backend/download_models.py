"""Optional one-time retrieval model download; no Groq calls or document processing."""
from app.models import encoder, reranker

if __name__ == "__main__":
    print("Downloading/loading the embedding model on CPU…", flush=True)
    encoder()
    print("Downloading/loading the reranker on CPU…", flush=True)
    reranker()
    print("Both retrieval models are ready. Model files are stored in backend/data/models.", flush=True)

