"""External Knowledge Base Manager supporting clean HTML, Markdown, and text indexing & search."""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from multi_agents.config import AppSettings
from multi_agents.models import (
    CreateKnowledgeBaseRequest,
    KnowledgeBaseRecord,
    KnowledgeDocSummary,
    new_id,
    utc_now_iso,
)
from multi_agents.persistence.base import SessionStore

KB_ALLOWED_EXTS = {".html", ".htm", ".md", ".txt", ".rst", ".json", ".yaml", ".yml"}
KB_IGNORED_DIRS = {
    ".git",
    "__pycache__",
    "node_modules",
    ".pytest_cache",
    ".venv",
    "reader",
    "reader_data",
    "dist",
    "build",
}
KB_META_FILES = {"readme.md", "agents.md", "changelog.md", "license.md"}

_STRIP_TAG_BLOCKS_RE = re.compile(
    r"<(script|style|svg|noscript|template)\b[^>]*>.*?</\1>",
    re.DOTALL | re.IGNORECASE,
)
_HTML_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.DOTALL | re.IGNORECASE)
_HTML_HEADING_RE = re.compile(r"<h([1-3])[^>]*>(.*?)</h\1>", re.DOTALL | re.IGNORECASE)
_HTML_BLOCK_BREAK_RE = re.compile(r"</?(?:p|div|br|li|tr|h[1-6]|section|article|blockquote|pre)\b[^>]*>", re.IGNORECASE)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_MD_HEADING_RE = re.compile(r"^(#{1,3})\s+(.+)$", re.MULTILINE)


def extract_clean_text(path: Path) -> tuple[str, list[str], str]:
    """Extract (title, headings, clean_text) from HTML, Markdown, or plain text."""
    raw = path.read_text(encoding="utf-8", errors="replace")
    ext = path.suffix.lower()

    if ext in {".html", ".htm"}:
        title_match = _HTML_TITLE_RE.search(raw)
        title = (
            re.sub(r"\s+", " ", html.unescape(title_match.group(1))).strip()
            if title_match
            else path.stem
        )
        cleaned_html = _STRIP_TAG_BLOCKS_RE.sub("\n", raw)
        headings: list[str] = []
        for m in _HTML_HEADING_RE.finditer(cleaned_html):
            h_text = re.sub(r"\s+", " ", html.unescape(_HTML_TAG_RE.sub("", m.group(2)))).strip()
            if h_text and len(headings) < 40:
                headings.append(h_text[:120])
        with_breaks = _HTML_BLOCK_BREAK_RE.sub("\n", cleaned_html)
        plain = html.unescape(_HTML_TAG_RE.sub(" ", with_breaks))
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in plain.splitlines()]
        text = "\n".join(ln for ln in lines if ln)
        return title, headings, text

    if ext == ".md":
        headings = [m.group(2).strip()[:120] for m in _MD_HEADING_RE.finditer(raw)][:40]
        title = headings[0] if headings else path.stem
        return title, headings, raw

    return path.stem, [], raw


def _tokenize_query(query: str) -> list[str]:
    """Tokenize mixed Chinese & English search queries cleanly."""
    q = query.strip().lower()
    if not q:
        return []
    tokens: list[str] = []
    # Words / identifiers (English/numbers/hyphens) and CJK runs
    for tok in re.findall(r"[a-z0-9_\-\.]{2,}|[\u4e00-\u9fff]{2,}", q):
        if tok not in tokens:
            tokens.append(tok)
    if not tokens:
        tokens = [q]
    return tokens


@dataclass
class _IndexedDoc:
    summary: KnowledgeDocSummary
    abs_path: Path
    text: str
    text_lower: str
    title_lower: str
    headings_lower: str


class KnowledgeBaseManager:
    """Indexes and searches connected external local knowledge bases (e.g. deep-research)."""

    def __init__(self, settings: AppSettings, store: SessionStore) -> None:
        self.settings = settings
        self.store = store
        self._docs: list[_IndexedDoc] = []
        self.ensure_default_kbs()
        self.refresh()

    def ensure_default_kbs(self) -> None:
        existing = self.store.get_knowledge_base("deep_research")
        dr_root = self.settings.deep_research_root
        if existing is None and dr_root.exists() and dr_root.is_dir():
            self.store.upsert_knowledge_base(
                KnowledgeBaseRecord(
                    id="deep_research",
                    name="Deep Research 深度调研知识库",
                    location=str(dr_root.resolve()),
                    description="本地深度技术调研报告归档（AgentFramework、FastInference、JEPA、Quantize、RSI、Harness-RL、PostTraining、蒸馏、强化学习、预训练等 HTML 报告）",
                    enabled=True,
                    is_builtin=True,
                    last_indexed_at=utc_now_iso(),
                )
            )
        elif existing is not None and existing.is_builtin:
            # Auto-heal location if the user relocated the sibling deep-research directory
            if not Path(existing.location).exists() and dr_root.exists() and dr_root.is_dir():
                existing.location = str(dr_root.resolve())
                existing.last_error = None
                self.store.upsert_knowledge_base(existing)

    def list_kbs(self) -> list[KnowledgeBaseRecord]:
        return self.store.list_knowledge_bases()

    def add_kb(self, req: CreateKnowledgeBaseRequest) -> KnowledgeBaseRecord:
        kb_path = Path(req.location).expanduser().resolve()
        kb = KnowledgeBaseRecord(
            id=new_id("kb"),
            name=req.name.strip(),
            location=str(kb_path),
            description=req.description.strip(),
            enabled=req.enabled,
            is_builtin=False,
        )
        if not kb_path.exists() or not kb_path.is_dir():
            kb.last_error = f"Directory does not exist: {req.location}"
        self.store.upsert_knowledge_base(kb)
        self.refresh()
        return self.store.get_knowledge_base(kb.id) or kb

    def toggle_kb(self, kb_id: str, enabled: bool) -> KnowledgeBaseRecord | None:
        kb = self.store.get_knowledge_base(kb_id)
        if kb is None:
            return None
        kb.enabled = enabled
        self.store.upsert_knowledge_base(kb)
        self.refresh()
        return kb

    def delete_kb(self, kb_id: str) -> bool:
        kb = self.store.get_knowledge_base(kb_id)
        if kb is None:
            return False
        if kb.is_builtin:
            raise PermissionError("Built-in knowledge base cannot be deleted (disable it instead).")
        deleted = self.store.delete_knowledge_base(kb_id)
        self.refresh()
        return deleted

    def refresh(self) -> list[KnowledgeDocSummary]:
        indexed: list[_IndexedDoc] = []
        for kb in self.store.list_knowledge_bases():
            if not kb.enabled:
                continue
            root = Path(kb.location).expanduser()
            if not root.exists() or not root.is_dir():
                kb.last_error = f"Directory not found: {kb.location}"
                kb.doc_count = 0
                self.store.upsert_knowledge_base(kb)
                continue

            candidate_paths: list[Path] = []
            for path in sorted(root.rglob("*")):
                if not path.is_file():
                    continue
                if path.suffix.lower() not in KB_ALLOWED_EXTS:
                    continue
                rel_parts = path.relative_to(root).parts
                if any(
                    part in KB_IGNORED_DIRS or part.startswith(".") or part.startswith(".venv")
                    for part in rel_parts
                ):
                    continue
                candidate_paths.append(path)

            # If a KB is an HTML report archive (e.g. deep-research), keep only HTML reports
            has_html = any(p.suffix.lower() in {".html", ".htm"} for p in candidate_paths)
            if has_html and kb.id == "deep_research":
                candidate_paths = [p for p in candidate_paths if p.suffix.lower() in {".html", ".htm"}]
            elif has_html:
                candidate_paths = [p for p in candidate_paths if p.name.lower() not in KB_META_FILES]

            count = 0
            for path in candidate_paths:
                rel_parts = path.relative_to(root).parts
                try:
                    title, headings, clean_text = extract_clean_text(path)
                except Exception:
                    continue
                rel_path = "/".join(rel_parts)
                summary = KnowledgeDocSummary(
                    kb_id=kb.id,
                    kb_name=kb.name,
                    rel_path=rel_path,
                    title=title,
                    format=path.suffix.lower().lstrip("."),
                    size=path.stat().st_size,
                    headings=headings[:15],
                )
                indexed.append(
                    _IndexedDoc(
                        summary=summary,
                        abs_path=path.resolve(),
                        text=clean_text,
                        text_lower=clean_text.lower(),
                        title_lower=title.lower(),
                        headings_lower=" ".join(headings).lower(),
                    )
                )
                count += 1

            kb.doc_count = count
            kb.last_error = None
            kb.last_indexed_at = utc_now_iso()
            self.store.upsert_knowledge_base(kb)

        self._docs = indexed
        return [d.summary for d in indexed]

    def list_docs(
        self, *, kb_id: str | None = None, allowed_kb_ids: list[str] | None = None
    ) -> list[KnowledgeDocSummary]:
        docs = self._docs
        if allowed_kb_ids:
            allowed = set(allowed_kb_ids)
            docs = [d for d in docs if d.summary.kb_id in allowed]
        if kb_id:
            docs = [d for d in docs if d.summary.kb_id == kb_id]
        return [d.summary for d in docs]

    def search(
        self,
        query: str,
        *,
        kb_id: str | None = None,
        allowed_kb_ids: list[str] | None = None,
        top_k: int = 5,
        min_score: float = 0.0,
    ) -> list[dict[str, Any]]:
        tokens = _tokenize_query(query)
        if not tokens:
            return []

        docs = self._docs
        if allowed_kb_ids:
            allowed = set(allowed_kb_ids)
            docs = [d for d in docs if d.summary.kb_id in allowed]
        if kb_id:
            docs = [d for d in docs if d.summary.kb_id == kb_id]

        scored: list[tuple[float, _IndexedDoc, list[str]]] = []
        for doc in docs:
            score = 0.0
            matched_tokens: list[str] = []
            for tok in tokens:
                in_title = tok in doc.title_lower or tok in doc.summary.rel_path.lower()
                in_head = tok in doc.headings_lower
                body_hits = doc.text_lower.count(tok)
                if in_title or in_head or body_hits > 0:
                    matched_tokens.append(tok)
                    score += (12.0 if in_title else 0.0) + (6.0 if in_head else 0.0) + min(body_hits, 20) * 0.8
            if score <= 0:
                continue
            # Bonus for matching multiple distinct query terms
            if len(tokens) > 1:
                score *= 1.0 + 0.4 * (len(matched_tokens) / len(tokens))
            if score < min_score:
                continue
            snippets = self._extract_snippets(doc.text, matched_tokens, max_snippets=3)
            scored.append((score, doc, snippets))

        scored.sort(key=lambda item: item[0], reverse=True)
        results: list[dict[str, Any]] = []
        for score, doc, snippets in scored[: max(1, min(top_k, 15))]:
            results.append(
                {
                    "kb_id": doc.summary.kb_id,
                    "kb_name": doc.summary.kb_name,
                    "rel_path": doc.summary.rel_path,
                    "title": doc.summary.title,
                    "score": round(score, 2),
                    "headings": doc.summary.headings[:8],
                    "snippets": snippets,
                }
            )
        return results

    @staticmethod
    def _extract_snippets(text: str, tokens: list[str], *, max_snippets: int = 3) -> list[str]:
        snippets: list[str] = []
        lines = text.splitlines()
        seen_idx: set[int] = set()
        for idx, line in enumerate(lines):
            low = line.lower()
            if any(tok in low for tok in tokens):
                if any(abs(idx - prev) <= 2 for prev in seen_idx):
                    continue
                seen_idx.add(idx)
                start = max(0, idx - 1)
                end = min(len(lines), idx + 3)
                chunk = " ".join(ln.strip() for ln in lines[start:end] if ln.strip())
                snippets.append(chunk[:420])
                if len(snippets) >= max_snippets:
                    break
        return snippets

    def get_raw_doc_path(self, kb_id: str, rel_path: str) -> Path:
        for doc in self._docs:
            if doc.summary.kb_id == kb_id and (
                doc.summary.rel_path == rel_path or doc.summary.rel_path.endswith(f"/{rel_path}")
            ):
                return doc.abs_path
        raise FileNotFoundError(f"Document '{rel_path}' not found in knowledge base '{kb_id}'.")

    def read_doc(
        self,
        kb_id: str,
        rel_path: str,
        *,
        allowed_kb_ids: list[str] | None = None,
        offset: int = 0,
        max_chars: int = 8000,
    ) -> dict[str, Any]:
        if allowed_kb_ids and kb_id not in set(allowed_kb_ids):
            raise PermissionError(f"Agent is not permitted to access knowledge base '{kb_id}'.")

        for doc in self._docs:
            if doc.summary.kb_id == kb_id and (
                doc.summary.rel_path == rel_path or doc.summary.rel_path.endswith(f"/{rel_path}")
            ):
                total = len(doc.text)
                start = max(0, min(offset, total))
                end = min(total, start + max(500, min(max_chars, 24000)))
                return {
                    "kb_id": doc.summary.kb_id,
                    "kb_name": doc.summary.kb_name,
                    "rel_path": doc.summary.rel_path,
                    "title": doc.summary.title,
                    "headings": doc.summary.headings,
                    "offset": start,
                    "returned_chars": end - start,
                    "total_chars": total,
                    "has_more": end < total,
                    "content": doc.text[start:end],
                }
        raise FileNotFoundError(f"Document '{rel_path}' not found in knowledge base '{kb_id}'.")
