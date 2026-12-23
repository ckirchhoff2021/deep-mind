"""DeepAgents per-Agent runtime backed by create_deep_agent, isolated LocalShellBackend & SqliteSaver."""

from __future__ import annotations

import asyncio
import sqlite3
import threading
from pathlib import Path
from typing import Any, Callable

from deepagents import FilesystemMiddleware, create_deep_agent
from deepagents.backends import LocalShellBackend
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import HumanMessage
from langchain_openai import ChatOpenAI
from langgraph.checkpoint.sqlite import SqliteSaver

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


def _content_to_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                txt = item.get("text") or item.get("content")
                if txt:
                    parts.append(str(txt))
        return "".join(parts)
    return "" if content is None else str(content)


class DeepAgentsRuntime:
    """Runs each individual Agent inside its own DeepAgent graph with isolated sandbox & checkpointing."""

    runtime_name = "deepagents"

    def __init__(
        self,
        settings: AppSettings,
        *,
        chat_model_factory: Callable[[ResolvedModelConfig, AgentProfile], BaseChatModel] | None = None,
    ) -> None:
        self.settings = settings
        self._chat_model_factory = chat_model_factory or self._default_chat_model_factory
        self._ckpt_lock = threading.Lock()
        self._checkpointer: SqliteSaver | None = None
        self._ckpt_conn: sqlite3.Connection | None = None

    @staticmethod
    def _default_chat_model_factory(
        model_cfg: ResolvedModelConfig, agent: AgentProfile
    ) -> BaseChatModel:
        if not model_cfg.configured:
            raise RuntimeError(
                f"LLM tier '{agent.model_tier}' is not configured for DeepAgents runtime. "
                "Please configure BRAIN_API_KEY / BRAIN_API_URL / BRAIN_MODEL_NAME in .env."
            )
        return ChatOpenAI(
            api_key=model_cfg.api_key,
            base_url=model_cfg.base_url,
            model=model_cfg.model_name,
            temperature=agent.temperature,
            max_tokens=agent.max_tokens,
            timeout=180,
            streaming=True,
        )

    def _get_checkpointer(self) -> SqliteSaver:
        with self._ckpt_lock:
            if self._checkpointer is None:
                db_path = Path(self.settings.checkpoints_db_path)
                db_path.parent.mkdir(parents=True, exist_ok=True)
                self._ckpt_conn = sqlite3.connect(str(db_path), check_same_thread=False)
                self._checkpointer = SqliteSaver(self._ckpt_conn)
            return self._checkpointer

    def _build_deep_agent(
        self,
        agent: AgentProfile,
        context: TurnContext,
        model: BaseChatModel,
    ) -> Any:
        system_prompt = build_system_prompt(agent, context)
        lc_tools = [spec.to_langchain_tool() for spec in context.tools]

        backend = LocalShellBackend(
            root_dir=str(context.sandbox.workspace_dir),
            virtual_mode=False,
            inherit_env=True,
        )

        middleware: list[Any] = []
        if agent.permission_mode == "readonly":
            middleware.append(
                FilesystemMiddleware(
                    backend=backend,
                    tools=["ls", "read_file", "glob", "grep"],
                )
            )
        elif agent.permission_mode == "workspace_rw":
            middleware.append(
                FilesystemMiddleware(
                    backend=backend,
                    tools=["ls", "read_file", "write_file", "edit_file", "glob", "grep"],
                )
            )

        skill_dirs = [sk.skill_dir for sk in context.mounted_skills] or None

        return create_deep_agent(
            model=model,
            system_prompt=system_prompt,
            tools=lc_tools,
            skills=skill_dirs,
            middleware=middleware,
            checkpointer=self._get_checkpointer(),
            backend=backend,
            name=f"mas_{agent.id}",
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
        model = self._chat_model_factory(model_cfg, agent)
        compiled = self._build_deep_agent(agent, context, model)
        user_prompt = format_transcript_for_agent(agent, context)
        thread_id = f"{context.session.id}:{agent.id}"

        loop = asyncio.get_running_loop()
        traces: list[ToolTrace] = []
        assistant_texts: list[str] = []

        def _push_event(payload: dict[str, Any]) -> None:
            fut = asyncio.run_coroutine_threadsafe(emit(payload), loop)
            try:
                fut.result(timeout=5.0)
            except Exception:
                pass

        def _run_stream_sync() -> None:
            config = {
                "configurable": {"thread_id": thread_id},
                "recursion_limit": max(10, context.max_tool_steps * 4),
            }
            for update in compiled.stream(
                {"messages": [HumanMessage(content=user_prompt)]},
                config=config,
                stream_mode="updates",
            ):
                if cancel_event.is_set():
                    break
                if not isinstance(update, dict):
                    continue
                for node_output in update.values():
                    if not isinstance(node_output, dict):
                        continue
                    for msg in node_output.get("messages", []):
                        msg_type = type(msg).__name__
                        if msg_type == "AIMessage":
                            tool_calls = getattr(msg, "tool_calls", None) or []
                            for tc in tool_calls:
                                tname = tc.get("name", "unknown") if isinstance(tc, dict) else getattr(tc, "name", "unknown")
                                targs = tc.get("args", {}) if isinstance(tc, dict) else getattr(tc, "args", {})
                                _push_event(
                                    {
                                        "type": "tool_call",
                                        "session_id": context.session.id,
                                        "round_num": context.round_num,
                                        "agent_id": agent.id,
                                        "agent_name": agent.name,
                                        "runtime": self.runtime_name,
                                        "tool_name": tname,
                                        "arguments": targs if isinstance(targs, dict) else {"raw": str(targs)},
                                    }
                                )
                            text = _content_to_text(getattr(msg, "content", ""))
                            if text.strip():
                                assistant_texts.append(text)
                                _push_event(
                                    {
                                        "type": "token_delta",
                                        "session_id": context.session.id,
                                        "round_num": context.round_num,
                                        "phase": context.phase,
                                        "agent_id": agent.id,
                                        "agent_name": agent.name,
                                        "runtime": self.runtime_name,
                                        "delta": text,
                                    }
                                )
                        elif msg_type == "ToolMessage":
                            tname = getattr(msg, "name", None) or "tool"
                            content_str = _content_to_text(getattr(msg, "content", ""))
                            trace = ToolTrace(
                                session_id=context.session.id,
                                agent_id=agent.id,
                                runtime=self.runtime_name,
                                tool_name=str(tname),
                                arguments={},
                                output=content_str[:4000],
                                success=not content_str.lower().startswith("error"),
                                duration_ms=0,
                            )
                            traces.append(trace)
                            _push_event(
                                {
                                    "type": "tool_result",
                                    "session_id": context.session.id,
                                    "round_num": context.round_num,
                                    "agent_id": agent.id,
                                    "agent_name": agent.name,
                                    "runtime": self.runtime_name,
                                    "tool_name": str(tname),
                                    "success": trace.success,
                                    "duration_ms": 0,
                                    "output_preview": trace.output[:600],
                                }
                            )

        await asyncio.to_thread(_run_stream_sync)

        final_text = assistant_texts[-1].strip() if assistant_texts else ""
        if not final_text and traces:
            final_text = f"（DeepAgents 已执行 {len(traces)} 次工具调用）"

        participant_ids = [p.id for p in context.participants if p.id != agent.id]
        return TurnResult(
            content=final_text,
            runtime_used=self.runtime_name,
            model_used=model_cfg.model_name or agent.model_tier,
            tool_traces=traces,
            mentions=extract_mentions(final_text, participant_ids),
        )
