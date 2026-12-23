"""LLM 调用封装：复用 research-cli/.env 中的 OpenAI 兼容接口，支持流式 SSE 输出。"""

from __future__ import annotations

from typing import Any, AsyncIterator

from openai import AsyncOpenAI

from .config import ModelProfile
from .doc_parser import ParsedDocument, select_relevant_context


def _create_client(profile: ModelProfile) -> AsyncOpenAI:
    return AsyncOpenAI(
        api_key=profile.api_key,
        base_url=profile.base_url,
        timeout=120.0,
        max_retries=1,
    )


def _supports_ark_thinking_toggle(profile: ModelProfile) -> bool:
    url = (profile.base_url or "").lower()
    return "volces.com" in url or url.endswith("/api/v3")


async def stream_chat_events(
    profile: ModelProfile,
    messages: list[dict[str, str]],
    temperature: float = 0.3,
    enable_thinking: bool = False,
) -> AsyncIterator[tuple[str, str]]:
    """流式返回 (kind, text)，kind 为 'reasoning' 或 'content'。

    默认在火山方舟 Ark 等支持 thinking 开关的端点上关闭深度思考以实现秒级首字响应；
    若模型拒绝该参数则自动回退到默认调用，并透传 reasoning_content 避免界面看似卡住。
    """
    client = _create_client(profile)
    kwargs: dict[str, Any] = {
        "model": profile.model_name,
        "messages": messages,
        "temperature": temperature,
        "stream": True,
    }
    if not enable_thinking and _supports_ark_thinking_toggle(profile):
        kwargs["extra_body"] = {"thinking": {"type": "disabled"}}

    try:
        stream = await client.chat.completions.create(**kwargs)
    except Exception:
        if "extra_body" not in kwargs:
            raise
        kwargs.pop("extra_body", None)
        stream = await client.chat.completions.create(**kwargs)

    async for chunk in stream:
        if not chunk.choices:
            continue
        delta = chunk.choices[0].delta
        rc = getattr(delta, "reasoning_content", None)
        if rc:
            yield ("reasoning", rc)
        text = getattr(delta, "content", None)
        if text:
            yield ("content", text)


async def stream_chat_completion(
    profile: ModelProfile,
    messages: list[dict[str, str]],
    temperature: float = 0.3,
    enable_thinking: bool = False,
) -> AsyncIterator[str]:
    async for kind, text in stream_chat_events(
        profile, messages, temperature=temperature, enable_thinking=enable_thinking
    ):
        if kind == "content":
            yield text


def build_summary_messages(doc: ParsedDocument) -> tuple[list[dict[str, str]], bool]:
    context, truncated = select_relevant_context(doc, query="核心结论 架构 关键技术 局限 对比")
    note = "（注：原文较长，以下为按章节均匀采样的核心内容。）\n\n" if truncated else ""
    system_prompt = (
        "你是一名资深技术研究助手，正在帮用户精读一份深度技术调研 HTML 报告。"
        "请基于原文事实输出结构化中文摘要，严禁编造原文未提及的数据或结论；"
        "遇到专有名词、论文名、指标名可保留英文。"
    )
    user_prompt = (
        f"请为以下调研报告生成清晰、可快速复习的结构化摘要：\n"
        f"- 标题：{doc.title}\n"
        f"- 文件名：{doc.filename}\n"
        f"- 原文约 {doc.char_count} 字符\n\n"
        "请按以下 Markdown 结构输出：\n"
        "### 核心结论（TL;DR）\n用 3–5 条精炼要点概括最关键判断。\n\n"
        "### 技术脉络与关键发现\n按主题梳理核心方案、演进路径或关键权衡。\n\n"
        "### 关键数据 / 对比结论\n列出原文中最值得记住的定量指标、基准或选型对比（如无则说明）。\n\n"
        "### 局限、风险与开放问题\n提炼原文指出的瓶颈、适用边界或未解难题。\n\n"
        "### 值得深入精读的章节\n推荐 3–5 个关键章节及阅读重点。\n\n"
        f"{note}--- 原文内容开始 ---\n{context}\n--- 原文内容结束 ---"
    )
    return (
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        truncated,
    )


def build_qa_messages(
    doc: ParsedDocument,
    history: list[dict[str, Any]],
    question: str,
    quote_text: str = "",
) -> tuple[list[dict[str, str]], bool]:
    retrieval_query = f"{quote_text} {question}".strip()
    context, truncated = select_relevant_context(doc, query=retrieval_query)
    truncate_tip = (
        "（提示：原文较长，已基于问题相关性筛选出最相关章节作为参考上下文。）\n"
        if truncated
        else ""
    )
    system_prompt = (
        f"你是一名专注深度技术报告精读的 AI 助手。当前正在阅读报告：《{doc.title}》（{doc.filename}）。\n"
        "回答原则：\n"
        "1. 严格优先依据下方报告原文作答，明确区分“原文内容”与“你的延伸解释”；\n"
        "2. 如原文未提及或信息不足，请坦诚说明，不要编造论文、数据或引用；\n"
        "3. 使用清晰简洁的中文 Markdown（列表、表格、加粗关键概念），必要时指出对应章节名。\n\n"
        f"{truncate_tip}"
        f"--- 报告正文 ---\n{context}\n--- 报告正文结束 ---"
    )
    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]

    # 保留最近 10 条历史消息，控制多轮上下文长度
    recent = history[-10:]
    for msg in recent:
        if msg.get("role") in ("user", "assistant") and msg.get("content"):
            content = msg["content"]
            if msg.get("role") == "user" and msg.get("quote_text"):
                content = f"> 引用原文：\n> {msg['quote_text']}\n\n{content}"
            messages.append({"role": msg["role"], "content": content})

    user_content = question.strip()
    if quote_text.strip():
        user_content = f"> 选中的原文片段：\n> {quote_text.strip()}\n\n请围绕上述片段回答：{user_content}"
    messages.append({"role": "user", "content": user_content})
    return messages, truncated


def build_note_messages(
    doc: ParsedDocument,
    summary_text: str = "",
    highlights: list[dict[str, Any]] | None = None,
    chat_messages: list[dict[str, Any]] | None = None,
    custom_focus: str = "",
) -> tuple[list[dict[str, str]], bool]:
    focus_query = custom_focus or " ".join((h.get("quote", "")[:80] for h in (highlights or [])[:8]))
    context, truncated = select_relevant_context(doc, query=focus_query, max_chars=36000)

    extras: list[str] = []
    if summary_text.strip():
        extras.append(f"## 已有摘要\n{summary_text.strip()[:4000]}")
    if highlights:
        hl_lines = []
        for idx, h in enumerate(highlights[:30], 1):
            line = f"{idx}. [{h.get('color', 'yellow')}] “{h.get('quote', '').strip()}”"
            if h.get("note", "").strip():
                line += f" —— 批注：{h['note'].strip()}"
            hl_lines.append(line)
        extras.append("## 用户的划词标记与批注\n" + "\n".join(hl_lines))
    if chat_messages:
        qa_lines = []
        for msg in chat_messages[-12:]:
            role_label = "问" if msg.get("role") == "user" else "答"
            qa_lines.append(f"- **{role_label}**：{msg.get('content', '').strip()[:600]}")
        extras.append("## 最近的 AI 问答记录\n" + "\n".join(qa_lines))

    extras_block = "\n\n".join(extras) if extras else "（暂无历史摘要、标记或问答，请直接依据原文整理。）"
    focus_instruction = f"\n用户特别关注的方向：{custom_focus.strip()}\n" if custom_focus.strip() else ""

    system_prompt = (
        "你是一名擅长知识沉淀的个人研究助理，请帮助用户将深度技术调研报告转化为可长期复查的结构化 Markdown 学习笔记。"
        "尽量整合用户的划词标记、批注和问答记录，突出真正值得记住的洞察与行动建议。"
    )
    user_prompt = (
        f"请为报告《{doc.title}》（{doc.filename}）生成一份可直接保存和复查的结构化笔记。\n"
        f"{focus_instruction}\n"
        "建议包含以下 Markdown 章节（可根据内容灵活调整）：\n"
        "## 一句话核心收获\n"
        "## 核心知识卡片 / 概念速记\n"
        "## 重点标记与批注提炼\n"
        "## 疑问解答与延伸思考\n"
        "## 可落地行动 / 后续待查清单（使用 `- [ ]` 复选框）\n\n"
        f"{extras_block}\n\n"
        f"--- 原文参考 ---\n{context}\n--- 原文参考结束 ---"
    )
    return (
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        truncated,
    )
