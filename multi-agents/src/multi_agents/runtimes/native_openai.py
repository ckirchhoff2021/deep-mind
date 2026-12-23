"""Lightweight native async ReAct runtime built directly on openai.AsyncOpenAI."""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any, Callable

from openai import AsyncOpenAI

from multi_agents.config import AppSettings, ResolvedModelConfig
from multi_agents.models import AgentProfile, ToolTrace
from multi_agents.runtimes.base import (
    EventEmitter,
    TurnContext,
    TurnResult,
    build_system_prompt,
    extract_mentions,
    format_transcript_for_agent,
)


class NativeOpenAIRuntime:
    """AsyncOpenAI-based runtime with streaming token output and bounded ReAct tool loops."""

    runtime_name = "native_openai"

    def __init__(
        self,
        settings: AppSettings,
        *,
        client_factory: Callable[[ResolvedModelConfig], Any] | None = None,
    ) -> None:
        self.settings = settings
        self._client_factory = client_factory or self._default_client_factory

    @staticmethod
    def _default_client_factory(model_cfg: ResolvedModelConfig) -> AsyncOpenAI:
        return AsyncOpenAI(
            api_key=model_cfg.api_key or "EMPTY",
            base_url=model_cfg.base_url,
            timeout=180.0,
        )

    async def run_turn(
        self,
        agent: AgentProfile,
        context: TurnContext,
        emit: EventEmitter,
        cancel_event: asyncio.Event,
    ) -> TurnResult:
        model_cfg = self.settings.resolve_model(
            agent.model_tier,
            model_override=agent.model_override,
            base_url_override=agent.base_url_override,
        )
        if not model_cfg.configured and self._client_factory is self._default_client_factory:
            raise RuntimeError(
                f"LLM tier '{agent.model_tier}' is not configured. "
                "Please set BRAIN_API_KEY / BRAIN_API_URL / BRAIN_MODEL_NAME in .env."
            )

        client = self._client_factory(model_cfg)
        system_prompt = build_system_prompt(agent, context)
        user_prompt = format_transcript_for_agent(agent, context)
        tool_map = {spec.name: spec for spec in context.tools}
        openai_tools = [spec.to_openai_tool() for spec in context.tools]

        messages: list[dict[str, Any]] = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        traces: list[ToolTrace] = []
        final_chunks: list[str] = []
        max_steps = max(1, context.max_tool_steps)

        for step in range(max_steps):
            if cancel_event.is_set():
                break

            kwargs: dict[str, Any] = {
                "model": model_cfg.model_name or "mock-model",
                "messages": messages,
                "temperature": agent.temperature,
                "stream": True,
            }
            if agent.max_tokens:
                kwargs["max_tokens"] = agent.max_tokens
            if openai_tools and step < max_steps - 1:
                kwargs["tools"] = openai_tools
                kwargs["tool_choice"] = "auto"

            content_buf: list[str] = []
            tool_calls_acc: dict[int, dict[str, Any]] = {}

            stream = await client.chat.completions.create(**kwargs)
            async for chunk in stream:
                if cancel_event.is_set():
                    break
                choices = getattr(chunk, "choices", None) or []
                if not choices:
                    continue
                delta = choices[0].delta
                delta_content = getattr(delta, "content", None)
                if delta_content:
                    content_buf.append(delta_content)
                    await emit(
                        {
                            "type": "token_delta",
                            "session_id": context.session.id,
                            "round_num": context.round_num,
                            "phase": context.phase,
                            "agent_id": agent.id,
                            "agent_name": agent.name,
                            "runtime": self.runtime_name,
                            "delta": delta_content,
                        }
                    )

                delta_tool_calls = getattr(delta, "tool_calls", None) or []
                for tc in delta_tool_calls:
                    idx = getattr(tc, "index", 0) or 0
                    entry = tool_calls_acc.setdefault(
                        idx,
                        {
                            "id": f"call_{step}_{idx}",
                            "type": "function",
                            "function": {"name": "", "arguments": ""},
                        },
                    )
                    if getattr(tc, "id", None):
                        entry["id"] = tc.id
                    fn = getattr(tc, "function", None)
                    if fn is not None:
                        if getattr(fn, "name", None):
                            entry["function"]["name"] += fn.name
                        if getattr(fn, "arguments", None):
                            entry["function"]["arguments"] += fn.arguments

            step_text = "".join(content_buf)
            ordered_tool_calls = [tool_calls_acc[i] for i in sorted(tool_calls_acc.keys())]

            if not ordered_tool_calls:
                if step_text:
                    final_chunks.append(step_text)
                break

            messages.append(
                {
                    "role": "assistant",
                    "content": step_text or None,
                    "tool_calls": ordered_tool_calls,
                }
            )

            for tc in ordered_tool_calls:
                if cancel_event.is_set():
                    break
                tool_name = tc["function"]["name"]
                raw_args = tc["function"]["arguments"] or "{}"
                try:
                    parsed_args = json.loads(raw_args)
                    if not isinstance(parsed_args, dict):
                        parsed_args = {"value": parsed_args}
                except json.JSONDecodeError:
                    parsed_args = {"raw": raw_args}

                await emit(
                    {
                        "type": "tool_call",
                        "session_id": context.session.id,
                        "round_num": context.round_num,
                        "agent_id": agent.id,
                        "agent_name": agent.name,
                        "runtime": self.runtime_name,
                        "tool_name": tool_name,
                        "arguments": parsed_args,
                    }
                )

                start_ts = time.perf_counter()
                spec = tool_map.get(tool_name)
                if spec is None:
                    success = False
                    output = f"Tool '{tool_name}' is not available or not permitted for agent '{agent.id}'."
                else:
                    try:
                        output = await spec.async_fn(parsed_args)
                        success = True
                    except Exception as exc:
                        success = False
                        output = f"Tool execution error ({type(exc).__name__}): {exc}"

                duration_ms = int((time.perf_counter() - start_ts) * 1000)
                trace = ToolTrace(
                    session_id=context.session.id,
                    agent_id=agent.id,
                    runtime=self.runtime_name,
                    tool_name=tool_name,
                    arguments=parsed_args,
                    output=str(output)[:4000],
                    success=success,
                    duration_ms=duration_ms,
                )
                traces.append(trace)

                await emit(
                    {
                        "type": "tool_result",
                        "session_id": context.session.id,
                        "round_num": context.round_num,
                        "agent_id": agent.id,
                        "agent_name": agent.name,
                        "runtime": self.runtime_name,
                        "tool_name": tool_name,
                        "success": success,
                        "duration_ms": duration_ms,
                        "output_preview": trace.output[:600],
                    }
                )

                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": str(output)[:12000],
                    }
                )

        final_text = "\n\n".join(c for c in final_chunks if c.strip()).strip()
        if not final_text and traces:
            final_text = f"（已完成 {len(traces)} 次工具调用，但未生成额外总结文本）"

        participant_ids = [p.id for p in context.participants if p.id != agent.id]
        return TurnResult(
            content=final_text,
            runtime_used=self.runtime_name,
            model_used=model_cfg.model_name or agent.model_tier,
            tool_traces=traces,
            mentions=extract_mentions(final_text, participant_ids),
        )
