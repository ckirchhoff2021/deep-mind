from __future__ import annotations

import gc
import json
import re
from collections import OrderedDict
from pathlib import Path
from typing import Callable, Dict, List, Optional

import numpy as np

from ..config import RetrievalConfig
from ..types import SearchHit

QUERY_INSTRUCTION = "Given a web search query, retrieve relevant passages that answer the query"


def _normalize_title_key(text: str) -> str:
    text = text.lower().strip()
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def _truncate_words(text: str, max_words: int) -> str:
    words = text.split()
    if len(words) <= max_words:
        return text
    return " ".join(words[:max_words]) + " ..."


class MiniWikiRetriever:
    """
    Local FAISS dense retriever backed by Qwen3-Embedding-0.6B-bf16 (MLX) + optional
    exact-title lexical boost + LRU query embedding cache.
    Strictly single-threaded/low-concurrency for Apple Silicon desktop friendliness.
    """

    def __init__(
        self,
        cfg: RetrievalConfig,
        query_encoder: Optional[Callable[[str], np.ndarray]] = None,
    ):
        self.cfg = cfg
        self._external_encoder = query_encoder
        self._embed_model = None
        self._embed_tokenizer = None
        self._dim = cfg.embedding_dim

        self.docs: List[Dict[str, str]] = []
        self._title_to_doc_id: Dict[str, int] = {}
        self._index = None
        self._query_cache: OrderedDict[str, np.ndarray] = OrderedDict()

        self._load_index()

    def _load_index(self) -> None:
        import faiss

        faiss.omp_set_num_threads(max(1, int(self.cfg.faiss_threads)))

        idx_dir = Path(self.cfg.index_dir)
        corpus_path = idx_dir / "corpus.jsonl"
        faiss_path = idx_dir / "faiss.index"
        meta_path = idx_dir / "index_meta.json"

        if not corpus_path.exists() or not faiss_path.exists():
            raise FileNotFoundError(
                f"Mini-Wiki index files missing in {idx_dir}. "
                "Run `cli.py prepare` first to build corpus.jsonl and faiss.index."
            )

        with open(corpus_path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                doc = json.loads(line)
                doc_id = len(self.docs)
                self.docs.append({"title": doc["title"], "text": doc["text"]})
                norm_title = _normalize_title_key(doc["title"])
                if norm_title and norm_title not in self._title_to_doc_id:
                    self._title_to_doc_id[norm_title] = doc_id

        self._index = faiss.read_index(str(faiss_path))
        self._dim = int(self._index.d)
        if meta_path.exists():
            with open(meta_path, "r", encoding="utf-8") as f:
                meta = json.load(f)
            if meta.get("embedding_dim"):
                self._dim = int(meta["embedding_dim"])

    def _ensure_embed_model(self) -> None:
        if self._external_encoder is not None or self._embed_model is not None:
            return
        from mlx_embeddings.utils import load as load_embed_model

        self._embed_model, self._embed_tokenizer = load_embed_model(str(self.cfg.embedding_model_path))

    def unload_encoder(self) -> None:
        """Optionally free the 0.6B embedding model if needed."""
        self._embed_model = None
        self._embed_tokenizer = None
        gc.collect()
        try:
            import mlx.core as mx

            fn = getattr(mx, "clear_cache", None) or getattr(getattr(mx, "metal", None), "clear_cache", None)
            if callable(fn):
                fn()
        except Exception:
            pass

    def encode_query(self, query: str) -> np.ndarray:
        key = query.strip()
        cached = self._query_cache.get(key)
        if cached is not None:
            self._query_cache.move_to_end(key)
            return cached

        if self._external_encoder is not None:
            vec = np.asarray(self._external_encoder(key), dtype=np.float32)
            norm = float(np.linalg.norm(vec)) + 1e-12
            vec = vec / norm
        else:
            import mlx.core as mx

            self._ensure_embed_model()
            formatted = f"Instruct: {QUERY_INSTRUCTION}\nQuery:{key}"
            ids = self._embed_tokenizer(
                formatted,
                return_tensors="mlx",
                truncation=True,
                max_length=256,
            )
            emb = self._embed_model(
                ids["input_ids"],
                attention_mask=ids["attention_mask"],
            ).text_embeds[0].astype(mx.float32)
            if self._dim < emb.shape[0]:
                emb = emb[: self._dim]
            norm = mx.sqrt(mx.sum(emb * emb)) + 1e-12
            emb = emb / norm
            mx.eval(emb)
            vec = np.asarray(emb.tolist(), dtype=np.float32)

        self._query_cache[key] = vec
        if len(self._query_cache) > self.cfg.query_cache_size:
            self._query_cache.popitem(last=False)
        return vec

    def search(self, query: str, top_k: Optional[int] = None) -> List[SearchHit]:
        clean_q = query.strip()
        if not clean_q:
            return []

        k = max(1, int(top_k or self.cfg.top_k))
        fetch_k = min(len(self.docs), max(k * 3, k + 5))

        q_vec = self.encode_query(clean_q).reshape(1, -1)
        scores, indices = self._index.search(q_vec, fetch_k)

        candidates: Dict[int, float] = {}
        for score, doc_id in zip(scores[0].tolist(), indices[0].tolist()):
            if doc_id < 0 or doc_id >= len(self.docs):
                continue
            candidates[doc_id] = float(score)

        # Lightweight exact-title lexical boost to help entity-exact hop-2 lookups
        if self.cfg.title_match_boost > 0:
            norm_q = _normalize_title_key(clean_q)
            exact_id = self._title_to_doc_id.get(norm_q)
            if exact_id is not None:
                base = candidates.get(exact_id, 0.5)
                candidates[exact_id] = base + self.cfg.title_match_boost

        ranked = sorted(candidates.items(), key=lambda kv: kv[1], reverse=True)[:k]
        hits: List[SearchHit] = []
        for doc_id, score in ranked:
            doc = self.docs[doc_id]
            hits.append(
                SearchHit(
                    doc_id=doc_id,
                    title=doc["title"],
                    text=_truncate_words(doc["text"], self.cfg.max_doc_words),
                    score=round(score, 4),
                )
            )
        return hits

    @staticmethod
    def format_hits(hits: List[SearchHit]) -> str:
        if not hits:
            return "No relevant Wikipedia passages found."
        blocks = []
        for i, h in enumerate(hits, start=1):
            blocks.append(f"[{i}] Title: {h.title}\n{h.text}")
        return "\n\n".join(blocks)
