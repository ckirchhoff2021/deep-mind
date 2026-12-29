from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

_TOOL_CALL_BLOCK_RE = re.compile(r"<tool_call>\s*(.*?)\s*</tool_call>", re.DOTALL | re.IGNORECASE)
_XML_FUNC_RE = re.compile(r"<function\s*=\s*([a-zA-Z0-9_\-]+)\s*>(.*?)</function>", re.DOTALL | re.IGNORECASE)
_XML_PARAM_RE = re.compile(r"<parameter\s*=\s*([a-zA-Z0-9_\-]+)\s*>(.*?)</parameter>", re.DOTALL | re.IGNORECASE)
_ANSWER_TAG_RE = re.compile(r"<answer>(.*?)</answer>", re.DOTALL | re.IGNORECASE)
_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


@dataclass
class ParsedAssistantOutput:
    """Parsed action from a single assistant generation turn (supports 1-2 tool calls per turn)."""

    kind: str  # "tool_call" | "answer" | "malformed"
    tool_name: Optional[str] = None
    tool_query: Optional[str] = None
    tool_calls: List[Tuple[str, str]] = field(default_factory=list)
    answer_text: Optional[str] = None
    has_answer_tag: bool = False
    malformed_reason: Optional[str] = None


def strip_thinking(text: str) -> str:
    cleaned = _THINK_BLOCK_RE.sub("", text)
    if "<think>" in cleaned and "</think>" not in cleaned:
        cleaned = cleaned.split("<think>", 1)[0]
    return cleaned.strip()


def _parse_tool_call_inner(inner: str) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """Parse inner contents of <tool_call>...</tool_call> (Qwen3.5 XML or JSON fallback)."""
    m_func = _XML_FUNC_RE.search(inner)
    if m_func:
        func_name = m_func.group(1).strip()
        body = m_func.group(2)
        params = {m.group(1).strip(): m.group(2).strip() for m in _XML_PARAM_RE.finditer(body)}
        query = params.get("query") or params.get("q") or params.get("search_query")
        if not query:
            return func_name, None, "missing_query_parameter"
        return func_name, query, None

    try:
        obj = json.loads(inner)
        if isinstance(obj, dict):
            func_name = str(obj.get("name", "")).strip()
            args = obj.get("arguments", {})
            if isinstance(args, str):
                args = json.loads(args)
            if isinstance(args, dict):
                query = str(args.get("query") or args.get("q") or "").strip()
                if func_name and query:
                    return func_name, query, None
    except Exception:
        pass

    return None, None, "unparseable_tool_call"


def parse_assistant_output(raw_text: str, max_calls_per_turn: int = 2) -> ParsedAssistantOutput:
    """
    Parse one assistant turn into:
      - tool_call (1 to max_calls_per_turn valid calls)
      - answer (<answer>...</answer> or fallback plain text)
      - malformed (broken <tool_call> block)
    """
    text = strip_thinking(raw_text)

    matches = list(_TOOL_CALL_BLOCK_RE.finditer(text))
    if matches:
        valid_calls: List[Tuple[str, str]] = []
        last_err: Optional[str] = None
        last_name: Optional[str] = None
        for m in matches[:max_calls_per_turn]:
            func_name, query, err = _parse_tool_call_inner(m.group(1))
            last_name = func_name
            if err or not func_name or not query:
                last_err = err or "invalid_tool_call"
            else:
                valid_calls.append((func_name, query))

        if not valid_calls:
            return ParsedAssistantOutput(
                kind="malformed",
                tool_name=last_name,
                malformed_reason=last_err or "invalid_tool_call",
            )
        return ParsedAssistantOutput(
            kind="tool_call",
            tool_name=valid_calls[0][0],
            tool_query=valid_calls[0][1],
            tool_calls=valid_calls,
        )

    if "<tool_call>" in text.lower():
        return ParsedAssistantOutput(kind="malformed", malformed_reason="unclosed_tool_call")

    m_ans = _ANSWER_TAG_RE.search(text)
    if m_ans:
        ans = m_ans.group(1).strip()
        return ParsedAssistantOutput(
            kind="answer",
            answer_text=ans,
            has_answer_tag=True,
        )

    fallback = text.strip()
    m_final = re.search(r"(?:final\s+answer|answer)\s*[:：]\s*(.+)", fallback, re.IGNORECASE)
    if m_final:
        fallback = m_final.group(1).strip().splitlines()[0].strip()
    elif fallback:
        lines = [ln.strip() for ln in fallback.splitlines() if ln.strip()]
        fallback = lines[-1] if lines else ""

    return ParsedAssistantOutput(
        kind="answer",
        answer_text=fallback,
        has_answer_tag=False,
    )
