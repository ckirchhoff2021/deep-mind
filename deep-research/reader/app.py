"""FastAPI 后端服务：提供 docs/ 阅读注入、流式 AI 摘要/问答/笔记生成、标记与笔记持久化。"""

from __future__ import annotations

import html
import json
import re
from typing import Any, AsyncIterator
from urllib.parse import quote as url_quote

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import DEFAULT_MODEL_ID, STATIC_DIR, get_model_profile, load_model_profiles
from .db import ReaderDB
from .doc_parser import get_parsed_document, list_documents, resolve_doc_path
from .llm import (
    build_note_messages,
    build_qa_messages,
    build_summary_messages,
    stream_chat_events,
)

app = FastAPI(title="Deep Research AI Reader", version="1.0.0")
db = ReaderDB()

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


# ---------- 请求模型 ----------
class SummaryGenerateRequest(BaseModel):
    model_id: str | None = DEFAULT_MODEL_ID
    enable_thinking: bool = False


class ChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=8000)
    quote_text: str = Field(default="", max_length=6000)
    model_id: str | None = DEFAULT_MODEL_ID
    enable_thinking: bool = False


class ProgressUpdateRequest(BaseModel):
    scroll_ratio: float = Field(..., ge=0.0, le=1.0)


class HighlightCreateRequest(BaseModel):
    quote: str = Field(..., min_length=1, max_length=6000)
    prefix: str = Field(default="", max_length=300)
    suffix: str = Field(default="", max_length=300)
    occurrence: int = Field(default=0, ge=0)
    color: str = Field(default="yellow")
    note: str = Field(default="", max_length=4000)
    heading_hint: str = Field(default="", max_length=300)


class HighlightUpdateRequest(BaseModel):
    color: str | None = None
    note: str | None = Field(default=None, max_length=4000)


class NoteCreateRequest(BaseModel):
    title: str = Field(default="未命名笔记", max_length=200)
    content: str = Field(default="", max_length=100000)
    source_type: str = Field(default="manual", max_length=40)
    tags: str = Field(default="", max_length=200)


class NoteUpdateRequest(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    content: str | None = Field(default=None, max_length=100000)
    tags: str | None = Field(default=None, max_length=200)


class NoteGenerateRequest(BaseModel):
    model_id: str | None = DEFAULT_MODEL_ID
    custom_focus: str = Field(default="", max_length=1000)
    save_directly: bool = False
    enable_thinking: bool = False


def _sse(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _ensure_doc(doc_id: str):
    try:
        return get_parsed_document(doc_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


# ---------- 页面与 iframe 注入 ----------
@app.get("/", response_class=FileResponse)
async def serve_index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/favicon.ico", include_in_schema=False)
async def serve_favicon():
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
        '<rect width="32" height="32" rx="8" fill="#2563eb"/>'
        '<path d="M9 9h14v3H9zm0 6h14v3H9zm0 6h9v3H9z" fill="#fff"/>'
        '</svg>'
    )
    return Response(content=svg, media_type="image/svg+xml")


@app.get("/doc/{doc_id}", response_class=HTMLResponse)
async def serve_document(doc_id: str):
    """以同源方式返回原始 HTML 报告，仅在内存中注入划词高亮桥接脚本（不修改原文件）。"""
    try:
        path = resolve_doc_path(doc_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    raw_html = path.read_text(encoding="utf-8", errors="replace")
    safe_doc_id = html.escape(path.name, quote=True)
    injection = (
        f'\n<script src="/static/iframe_bridge.js" data-doc-id="{safe_doc_id}" defer></script>\n'
    )
    if re.search(r"</body>", raw_html, flags=re.IGNORECASE):
        injected_html = re.sub(
            r"</body>",
            lambda _: injection + "</body>",
            raw_html,
            count=1,
            flags=re.IGNORECASE,
        )
    else:
        injected_html = raw_html + injection

    return HTMLResponse(
        content=injected_html,
        headers={"Cache-Control": "no-store"},
    )


# ---------- 元信息与文档列表 ----------
@app.get("/api/health")
async def health_check():
    return {"status": "ok"}


@app.get("/api/models")
async def list_models():
    profiles = load_model_profiles()
    return {
        "default": DEFAULT_MODEL_ID,
        "models": [p.public_dict() for p in profiles.values()],
    }


@app.get("/api/docs")
async def api_list_docs():
    docs = list_documents()
    stats_map = db.get_doc_stats_map()
    return {
        "docs": [d.summary_dict(stats_map.get(d.doc_id)) for d in docs],
        "total": len(docs),
    }


@app.get("/api/docs/{doc_id}/state")
async def api_doc_state(doc_id: str):
    doc = _ensure_doc(doc_id)
    db.touch_doc(doc.doc_id)
    counts = db.get_doc_counts(doc.doc_id)
    return {
        "doc": doc.summary_dict(counts),
        "headings": doc.headings[:60],
        "summary": db.get_latest_summary(doc.doc_id),
        "messages": db.list_chat_messages(doc.doc_id),
        "highlights": db.list_highlights(doc.doc_id),
        "notes": db.list_notes(doc_id=doc.doc_id),
    }


@app.post("/api/docs/{doc_id}/progress")
async def api_update_progress(doc_id: str, req: ProgressUpdateRequest):
    _ensure_doc(doc_id)
    saved = db.update_doc_progress(doc_id, req.scroll_ratio)
    return {"doc_id": doc_id, "scroll_ratio": saved}


# ---------- AI 摘要（SSE 流式 + 缓存） ----------
@app.post("/api/docs/{doc_id}/summary/stream")
async def api_stream_summary(doc_id: str, req: SummaryGenerateRequest):
    doc = _ensure_doc(doc_id)
    try:
        profile = get_model_profile(req.model_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    messages, truncated = build_summary_messages(doc)

    async def event_gen() -> AsyncIterator[str]:
        parts: list[str] = []
        yield _sse(
            "meta",
            {
                "model_id": profile.id,
                "model_name": profile.model_name,
                "truncated": truncated,
                "thinking": req.enable_thinking,
            },
        )
        try:
            async for kind, text in stream_chat_events(
                profile, messages, temperature=0.25, enable_thinking=req.enable_thinking
            ):
                if kind == "reasoning":
                    yield _sse("reasoning", {"text": text})
                else:
                    parts.append(text)
                    yield _sse("delta", {"text": text})
            full_text = "".join(parts).strip()
            if not full_text:
                yield _sse("error", {"message": "模型未返回有效摘要内容，请重试或切换 LITE 模型。"})
                return
            saved = db.save_summary(doc.doc_id, profile.id, profile.model_name, full_text)
            yield _sse("done", {"summary": saved})
        except Exception as exc:
            yield _sse("error", {"message": f"摘要生成失败：{exc}"})

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---------- AI 问答（SSE 流式 + 多轮历史） ----------
@app.post("/api/docs/{doc_id}/chat/stream")
async def api_stream_chat(doc_id: str, req: ChatRequest):
    doc = _ensure_doc(doc_id)
    try:
        profile = get_model_profile(req.model_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    history = db.list_chat_messages(doc.doc_id)
    user_msg = db.add_chat_message(
        doc_id=doc.doc_id,
        role="user",
        content=req.question.strip(),
        quote_text=req.quote_text.strip(),
        model_id=profile.id,
        model_name=profile.model_name,
    )
    messages, truncated = build_qa_messages(doc, history, req.question, req.quote_text)

    async def event_gen() -> AsyncIterator[str]:
        parts: list[str] = []
        yield _sse(
            "meta",
            {
                "user_message": user_msg,
                "model_id": profile.id,
                "model_name": profile.model_name,
                "truncated": truncated,
                "thinking": req.enable_thinking,
            },
        )
        try:
            async for kind, text in stream_chat_events(
                profile, messages, temperature=0.35, enable_thinking=req.enable_thinking
            ):
                if kind == "reasoning":
                    yield _sse("reasoning", {"text": text})
                else:
                    parts.append(text)
                    yield _sse("delta", {"text": text})
            full_text = "".join(parts).strip()
            assistant_msg = db.add_chat_message(
                doc_id=doc.doc_id,
                role="assistant",
                content=full_text,
                model_id=profile.id,
                model_name=profile.model_name,
            )
            yield _sse("done", {"assistant_message": assistant_msg})
        except Exception as exc:
            yield _sse("error", {"message": f"问答请求失败：{exc}"})

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.delete("/api/docs/{doc_id}/chat")
async def api_clear_chat(doc_id: str):
    _ensure_doc(doc_id)
    deleted = db.clear_chat_messages(doc_id)
    return {"deleted": deleted}


# ---------- 划词高亮标记 ----------
@app.get("/api/docs/{doc_id}/highlights")
async def api_list_highlights(doc_id: str):
    _ensure_doc(doc_id)
    return {"highlights": db.list_highlights(doc_id)}


@app.post("/api/docs/{doc_id}/highlights")
async def api_create_highlight(doc_id: str, req: HighlightCreateRequest):
    _ensure_doc(doc_id)
    hl = db.create_highlight(
        doc_id=doc_id,
        quote=req.quote.strip(),
        prefix=req.prefix,
        suffix=req.suffix,
        occurrence=req.occurrence,
        color=req.color,
        note=req.note.strip(),
        heading_hint=req.heading_hint.strip(),
    )
    return {"highlight": hl}


@app.patch("/api/highlights/{highlight_id}")
async def api_update_highlight(highlight_id: str, req: HighlightUpdateRequest):
    updated = db.update_highlight(highlight_id, color=req.color, note=req.note)
    if not updated:
        raise HTTPException(status_code=404, detail="未找到该标记")
    return {"highlight": updated}


@app.delete("/api/highlights/{highlight_id}")
async def api_delete_highlight(highlight_id: str):
    ok = db.delete_highlight(highlight_id)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到该标记")
    return {"deleted": True}


# ---------- 笔记 CRUD 与 AI 自动生成 ----------
@app.get("/api/docs/{doc_id}/notes")
async def api_list_doc_notes(doc_id: str):
    _ensure_doc(doc_id)
    return {"notes": db.list_notes(doc_id=doc_id)}


@app.post("/api/docs/{doc_id}/notes")
async def api_create_note(doc_id: str, req: NoteCreateRequest):
    _ensure_doc(doc_id)
    note = db.create_note(
        doc_id=doc_id,
        title=req.title,
        content=req.content,
        source_type=req.source_type,
        tags=req.tags,
    )
    return {"note": note}


@app.patch("/api/notes/{note_id}")
async def api_update_note(note_id: str, req: NoteUpdateRequest):
    updated = db.update_note(note_id, title=req.title, content=req.content, tags=req.tags)
    if not updated:
        raise HTTPException(status_code=404, detail="未找到该笔记")
    return {"note": updated}


@app.delete("/api/notes/{note_id}")
async def api_delete_note(note_id: str):
    ok = db.delete_note(note_id)
    if not ok:
        raise HTTPException(status_code=404, detail="未找到该笔记")
    return {"deleted": True}


@app.post("/api/docs/{doc_id}/notes/generate/stream")
async def api_generate_note_stream(doc_id: str, req: NoteGenerateRequest):
    doc = _ensure_doc(doc_id)
    try:
        profile = get_model_profile(req.model_id)
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    summary = db.get_latest_summary(doc.doc_id)
    highlights = db.list_highlights(doc.doc_id)
    chats = db.list_chat_messages(doc.doc_id)
    messages, truncated = build_note_messages(
        doc=doc,
        summary_text=(summary["content"] if summary else ""),
        highlights=highlights,
        chat_messages=chats,
        custom_focus=req.custom_focus,
    )

    async def event_gen() -> AsyncIterator[str]:
        parts: list[str] = []
        yield _sse(
            "meta",
            {
                "model_id": profile.id,
                "model_name": profile.model_name,
                "truncated": truncated,
            },
        )
        try:
            async for kind, text in stream_chat_events(
                profile, messages, temperature=0.3, enable_thinking=req.enable_thinking
            ):
                if kind == "reasoning":
                    yield _sse("reasoning", {"text": text})
                else:
                    parts.append(text)
                    yield _sse("delta", {"text": text})
            full_text = "".join(parts).strip()
            default_title = f"精读笔记 · {doc.path.stem}"
            saved_note = db.create_note(
                doc_id=doc.doc_id,
                title=default_title,
                content=full_text,
                source_type="ai_generated",
                tags="AI笔记",
            )
            yield _sse("done", {"note": saved_note})
        except Exception as exc:
            yield _sse("error", {"message": f"笔记生成失败：{exc}"})

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---------- 跨文档「全部笔记」与 Markdown 导出 ----------
@app.get("/api/notes/all")
async def api_all_notes(q: str = Query(default="", max_length=200)):
    docs_map = {d.doc_id: d.title for d in list_documents()}
    notes = db.list_notes(doc_id=None, query=q)
    for n in notes:
        n["doc_title"] = docs_map.get(n["doc_id"], n["doc_id"])
    highlights = db.list_all_highlights_with_notes(query=q)
    for h in highlights:
        h["doc_title"] = docs_map.get(h["doc_id"], h["doc_id"])
    return {"notes": notes, "highlights": highlights}


@app.get("/api/docs/{doc_id}/export.md")
async def api_export_doc_markdown(doc_id: str):
    doc = _ensure_doc(doc_id)
    summary = db.get_latest_summary(doc.doc_id)
    highlights = db.list_highlights(doc.doc_id)
    notes = db.list_notes(doc_id=doc.doc_id)
    chats = db.list_chat_messages(doc.doc_id)

    lines: list[str] = [
        f"# {doc.title}",
        "",
        f"- 来源文件：`docs/{doc.filename}`",
        f"- 字符数：约 {doc.char_count}",
        "",
    ]

    if summary:
        lines.extend([
            "## AI 摘要",
            f"> 模型：`{summary['model_name']}` · 更新时间：{summary['updated_at']}",
            "",
            summary["content"],
            "",
        ])

    if highlights:
        lines.append("## 划词标记与批注")
        lines.append("")
        color_labels = {"yellow": "重点", "green": "启发", "blue": "待查", "pink": "存疑"}
        for idx, h in enumerate(highlights, 1):
            label = color_labels.get(h["color"], h["color"])
            lines.append(f"### 标记 {idx}（{label}）")
            if h.get("heading_hint"):
                lines.append(f"*章节：{h['heading_hint']}*")
            lines.append(f"> {h['quote']}")
            if h.get("note"):
                lines.append("")
                lines.append(f"**批注**：{h['note']}")
            lines.append("")

    if notes:
        lines.append("## 阅读笔记")
        lines.append("")
        for n in notes:
            lines.append(f"### {n['title']}")
            meta_parts = [f"更新时间：{n['updated_at']}"]
            if n.get("tags"):
                meta_parts.append(f"标签：{n['tags']}")
            lines.append(f"*{' · '.join(meta_parts)}*")
            lines.append("")
            lines.append(n["content"])
            lines.append("")

    if chats:
        lines.append("## AI 问答记录")
        lines.append("")
        for msg in chats:
            role_title = "用户" if msg["role"] == "user" else "AI"
            lines.append(f"**{role_title}**（{msg['created_at']}）：")
            if msg.get("quote_text"):
                lines.append(f"> 引用：{msg['quote_text']}")
            lines.append("")
            lines.append(msg["content"])
            lines.append("")

    filename = f"{doc.path.stem}-阅读笔记.md"
    encoded_filename = url_quote(filename)
    return PlainTextResponse(
        content="\n".join(lines).strip() + "\n",
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_filename}"
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request, exc: Exception):
    return JSONResponse(status_code=500, content={"detail": f"服务器内部错误：{exc}"})
