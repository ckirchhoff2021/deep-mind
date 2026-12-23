"""安全解析 docs/*.html：提取标题、章节结构与纯文本，支持按 mtime 缓存与相关段落筛选。"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup

from .config import DOCS_DIR, MAX_CONTEXT_CHARS

_WORD_RE = re.compile(r"[a-zA-Z0-9_]+|[\u4e00-\u9fff]{2,}")


@dataclass
class DocSection:
    heading: str
    text: str


@dataclass
class ParsedDocument:
    doc_id: str
    filename: str
    path: Path
    title: str
    size_bytes: int
    mtime: float
    full_text: str
    char_count: int
    headings: list[str]
    sections: list[DocSection]

    def summary_dict(self, stats: dict[str, Any] | None = None) -> dict[str, Any]:
        s = stats or {}
        scroll_ratio = float(s.get("scroll_ratio", 0.0) or 0.0)
        return {
            "doc_id": self.doc_id,
            "filename": self.filename,
            "title": self.title,
            "size_bytes": self.size_bytes,
            "char_count": self.char_count,
            "est_minutes": max(1, round(self.char_count / 500)),
            "mtime": self.mtime,
            "heading_count": len(self.headings),
            "highlight_count": s.get("highlight_count", 0),
            "note_count": s.get("note_count", 0),
            "has_summary": s.get("has_summary", False),
            "chat_count": s.get("chat_count", 0),
            "scroll_ratio": scroll_ratio,
            "last_opened_at": s.get("last_opened_at"),
        }


_CACHE: dict[str, tuple[float, int, ParsedDocument]] = {}


def resolve_doc_path(doc_id: str) -> Path:
    """严格防止路径穿越，只允许访问 docs/ 目录顶层的 .html 文件。"""
    if not doc_id or "\x00" in doc_id or "/" in doc_id or "\\" in doc_id:
        raise FileNotFoundError(f"非法文档标识: {doc_id!r}")
    if not doc_id.lower().endswith(".html"):
        raise FileNotFoundError(f"仅支持 HTML 文档: {doc_id!r}")
    docs_root = DOCS_DIR.resolve()
    candidate = (docs_root / doc_id).resolve()
    if candidate.parent != docs_root or not candidate.is_file():
        raise FileNotFoundError(f"未找到文档: {doc_id}")
    return candidate


def _clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _parse_html_file(path: Path) -> ParsedDocument:
    stat = path.stat()
    raw = path.read_text(encoding="utf-8", errors="replace")
    soup = BeautifulSoup(raw, "lxml")

    title_tag = soup.find("title")
    title = _clean_text(title_tag.get_text(" ")) if title_tag else path.stem

    for tag in soup(["script", "style", "noscript", "svg", "template"]):
        tag.decompose()

    headings: list[str] = []
    sections: list[DocSection] = []
    current_heading = title
    current_parts: list[str] = []

    def flush_section() -> None:
        nonlocal current_parts
        merged = "\n".join(p for p in current_parts if p).strip()
        if merged:
            sections.append(DocSection(heading=current_heading, text=merged))
        current_parts = []

    body = soup.body or soup
    seen_texts: set[str] = set()
    for elem in body.find_all(["h1", "h2", "h3", "h4", "p", "li", "blockquote", "pre", "tr"], recursive=True):
        # 避免父子嵌套重复抓取（例如 li 内含 p）
        if elem.name == "p" and elem.find_parent(["li", "blockquote", "td", "th"]):
            continue
        if elem.name == "li" and elem.find_parent("li"):
            continue
        txt = _clean_text(elem.get_text(" "))
        if not txt:
            continue
        if elem.name in ("h1", "h2", "h3", "h4"):
            flush_section()
            current_heading = txt
            if elem.name in ("h2", "h3") and txt not in headings:
                headings.append(txt)
            current_parts.append(f"## {txt}")
        else:
            if len(txt) < 2:
                continue
            if elem.name == "tr":
                cells = [_clean_text(c.get_text(" ")) for c in elem.find_all(["th", "td"])]
                txt = " | ".join(c for c in cells if c)
            if txt and txt not in seen_texts:
                seen_texts.add(txt)
                current_parts.append(txt)
    flush_section()

    full_text = "\n\n".join(s.text for s in sections) if sections else _clean_text(body.get_text(" "))
    return ParsedDocument(
        doc_id=path.name,
        filename=path.name,
        path=path,
        title=title,
        size_bytes=stat.st_size,
        mtime=stat.st_mtime,
        full_text=full_text,
        char_count=len(full_text),
        headings=headings,
        sections=sections,
    )


def get_parsed_document(doc_id: str) -> ParsedDocument:
    path = resolve_doc_path(doc_id)
    stat = path.stat()
    cached = _CACHE.get(path.name)
    if cached and cached[0] == stat.st_mtime and cached[1] == stat.st_size:
        return cached[2]
    doc = _parse_html_file(path)
    _CACHE[path.name] = (stat.st_mtime, stat.st_size, doc)
    return doc


def list_documents() -> list[ParsedDocument]:
    if not DOCS_DIR.exists():
        return []
    docs: list[ParsedDocument] = []
    for path in sorted(DOCS_DIR.glob("*.html"), key=lambda p: p.name.lower()):
        if not path.is_file():
            continue
        try:
            docs.append(get_parsed_document(path.name))
        except Exception:
            continue
    return docs


def _tokenize(text: str) -> list[str]:
    tokens: list[str] = []
    for m in _WORD_RE.finditer(text.lower()):
        tok = m.group(0)
        if re.match(r"^[\u4e00-\u9fff]+$", tok) and len(tok) > 2:
            # 中文滑窗二元词，提升短词召回率
            for i in range(len(tok) - 1):
                tokens.append(tok[i : i + 2])
        else:
            tokens.append(tok)
    return tokens


def select_relevant_context(doc: ParsedDocument, query: str = "", max_chars: int = MAX_CONTEXT_CHARS) -> tuple[str, bool]:
    """返回 (context_text, was_truncated)。未超阈值时返回全文。"""
    if len(doc.full_text) <= max_chars or not doc.sections:
        return doc.full_text, False

    q_tokens = set(_tokenize(query))
    if not q_tokens:
        # 摘要/无特定问题场景：均匀采样章节（保留开头与结尾）
        budget_per = max(400, max_chars // max(1, len(doc.sections)))
        parts = []
        used = 0
        for sec in doc.sections:
            chunk = sec.text[:budget_per]
            if used + len(chunk) > max_chars:
                break
            parts.append(chunk)
            used += len(chunk)
        return "\n\n---\n\n".join(parts), True

    # 按章节相关性评分（标题权重更高）
    doc_freq: dict[str, int] = {}
    sec_tokens: list[list[str]] = []
    for sec in doc.sections:
        toks = _tokenize(sec.text)
        sec_tokens.append(toks)
        for t in set(toks):
            doc_freq[t] = doc_freq.get(t, 0) + 1

    total_docs = len(doc.sections)
    scored: list[tuple[float, int, DocSection]] = []
    for idx, sec in enumerate(doc.sections):
        toks = sec_tokens[idx]
        heading_toks = set(_tokenize(sec.heading))
        tf: dict[str, int] = {}
        for t in toks:
            tf[t] = tf.get(t, 0) + 1
        score = 0.0
        for qt in q_tokens:
            if qt in tf:
                idf = math.log((total_docs + 1) / (doc_freq.get(qt, 0) + 1)) + 1.0
                score += (1.0 + math.log(tf[qt])) * idf
            if qt in heading_toks:
                score += 4.0
        # 开头概览略微加权
        if idx == 0:
            score += 1.5
        scored.append((score, idx, sec))

    scored.sort(key=lambda item: item[0], reverse=True)
    chosen_indices: list[int] = []
    used = 0
    for _score, idx, sec in scored:
        sec_len = len(sec.text) + 12
        if used + sec_len <= max_chars:
            chosen_indices.append(idx)
            used += sec_len
        elif used < max_chars * 0.7:
            # 尽量塞入高相关片段的前部
            chosen_indices.append(idx)
            break

    chosen_indices.sort()
    parts = [doc.sections[i].text for i in chosen_indices]
    joined = "\n\n---\n\n".join(parts)
    if len(joined) > max_chars:
        joined = joined[:max_chars]
    return joined, True
