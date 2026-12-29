from __future__ import annotations

import gc
import json
import time
from pathlib import Path
from typing import Any, Dict, List

import numpy as np

from ..config import DEFAULT_EMBED_MODEL


def _format_doc_for_embedding(title: str, text: str) -> str:
    return f"{title}\n{text}"


def _clear_mlx_cache() -> None:
    try:
        import mlx.core as mx

        fn = getattr(mx, "clear_cache", None) or getattr(getattr(mx, "metal", None), "clear_cache", None)
        if callable(fn):
            fn()
    except Exception:
        pass


def build_faiss_index(
    index_dir: str | Path = "data/hotpot_mini_wiki",
    embedding_model_path: str = DEFAULT_EMBED_MODEL,
    embedding_dim: int = 512,
    max_length: int = 512,
    faiss_threads: int = 2,
    force_rebuild: bool = False,
    log_every: int = 250,
) -> Dict[str, Any]:
    """
    Encode corpus.jsonl sequentially with Qwen3-Embedding-0.6B-bf16 (MLX) and save a
    FAISS IndexFlatIP index. Designed for low memory & zero desktop lag on Apple Silicon.
    """
    import faiss
    import mlx.core as mx
    from mlx_embeddings.utils import load as load_embed_model

    faiss.omp_set_num_threads(max(1, int(faiss_threads)))

    out_dir = Path(index_dir)
    corpus_path = out_dir / "corpus.jsonl"
    faiss_path = out_dir / "faiss.index"
    meta_path = out_dir / "index_meta.json"

    if not corpus_path.exists():
        raise FileNotFoundError(f"corpus.jsonl not found in {out_dir}. Run prepare step first.")

    docs: List[Dict[str, Any]] = []
    with open(corpus_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                docs.append(json.loads(line))

    if not force_rebuild and faiss_path.exists() and meta_path.exists():
        with open(meta_path, "r", encoding="utf-8") as f:
            existing = json.load(f)
        if (
            existing.get("num_docs") == len(docs)
            and existing.get("embedding_dim") == embedding_dim
            and existing.get("embedding_model_path") == str(embedding_model_path)
        ):
            print(
                f"[index_builder] Reusing existing FAISS index ({len(docs)} docs, dim={embedding_dim}) -> {faiss_path}"
            )
            return existing

    # Cap MLX Metal cache so macOS stays responsive
    set_cache_limit = getattr(mx, "set_cache_limit", None)
    if callable(set_cache_limit):
        set_cache_limit(1024 * 1024 * 1024)  # 1 GB cache cap during indexing

    t0 = time.perf_counter()
    print(f"[index_builder] Loading embedding model: {embedding_model_path}")
    model, tokenizer = load_embed_model(str(embedding_model_path))
    full_dim = int(getattr(getattr(model, "config", None), "hidden_size", 1024))
    dim = min(embedding_dim, full_dim) if embedding_dim > 0 else full_dim

    print(
        f"[index_builder] Encoding {len(docs)} Mini-Wiki passages sequentially "
        f"(dim={dim}, max_length={max_length}, threads={faiss_threads})..."
    )

    embeddings = np.zeros((len(docs), dim), dtype=np.float32)

    for idx, doc in enumerate(docs):
        content = _format_doc_for_embedding(doc["title"], doc["text"])
        encoded = tokenizer(
            content,
            return_tensors="mlx",
            truncation=True,
            max_length=max_length,
        )
        emb = model(
            encoded["input_ids"],
            attention_mask=encoded["attention_mask"],
        ).text_embeds[0].astype(mx.float32)

        if dim < emb.shape[0]:
            emb = emb[:dim]
        norm = mx.sqrt(mx.sum(emb * emb)) + 1e-12
        emb = emb / norm
        mx.eval(emb)
        embeddings[idx] = np.asarray(emb.tolist(), dtype=np.float32)

        if (idx + 1) % 64 == 0:
            _clear_mlx_cache()
        if (idx + 1) % 128 == 0:
            time.sleep(0.01)  # brief yield to keep macOS UI smooth
        if (idx + 1) % log_every == 0 or (idx + 1) == len(docs):
            elapsed = time.perf_counter() - t0
            rate = (idx + 1) / max(elapsed, 1e-6)
            eta = (len(docs) - idx - 1) / max(rate, 1e-6)
            print(
                f"[index_builder] {idx + 1}/{len(docs)} docs "
                f"({rate:.1f} docs/s, elapsed {elapsed:.1f}s, ETA {eta:.1f}s)",
                flush=True,
            )

    index = faiss.IndexFlatIP(dim)
    index.add(embeddings)
    faiss.write_index(index, str(faiss_path))

    elapsed_total = round(time.perf_counter() - t0, 2)
    meta = {
        "num_docs": len(docs),
        "embedding_dim": dim,
        "embedding_model_path": str(embedding_model_path),
        "max_length": max_length,
        "elapsed_sec": elapsed_total,
    }
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2, ensure_ascii=False)

    # Free embedding model cleanly
    del model, tokenizer, embeddings, index
    gc.collect()
    _clear_mlx_cache()

    print(f"[index_builder] Saved FAISS index ({len(docs)} docs, {elapsed_total}s) -> {faiss_path}")
    return meta
