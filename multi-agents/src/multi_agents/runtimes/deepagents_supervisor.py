"""Optional native DeepAgents Supervisor + Specialist SubAgents collaboration runner."""

from __future__ import annotations

import asyncio
from typing import Any

from deepagents import FilesystemMiddleware, SubAgent, create_deep_agent
from deepagents.backends import LocalShellBackend
from langchain_core.messages import HumanMessage

from multi_agents.config import AppSettings
from multi_agents.models import AgentProfile, SessionMessage, SessionRecord, ToolTrace
from multi_agents.runtimes.base import EventEmitter
from multi_agents.runtimes.deepagents_runtime import DeepAgentsRuntime, _content_to_text
from multi_agents.sandbox.board import SharedBoard
from multi_agents.sandbox.environment import SandboxManager
from multi_agents.skills.external_sources import ExternalSourceManager
from multi_agents.skills.registry import SkillRegistry
from multi_agents.skills.tool_loader import build_agent_toolset


class DeepAgentsSupervisorRunner:
    """Compiles selected participants into a DeepAgents Supervisor + SubAgents graph."""

    def __init__(
        self,
        settings: AppSettings,
        deepagents_runtime: DeepAgentsRuntime,
        sandbox_mgr: SandboxManager,
        skill_registry: SkillRegistry,
        external_source_mgr: ExternalSourceManager,
    ) -> None:
        self.settings = settings
        self.da_runtime = deepagents_runtime
        self.sandbox_mgr = sandbox_mgr
        self.skill_registry = skill_registry
        self.external_source_mgr = external_source_mgr

    async def run_session(
        self,
        *,
        session: SessionRecord,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        emit: EventEmitter,
        cancel_event: asyncio.Event,
    ) -> tuple[list[SessionMessage], str]:
        if not participants:
            raise ValueError("No participants configured for DeepAgents Supervisor mode.")

        moderator = next((p for p in participants if p.stance == "moderator"), participants[0])
        specialists = [p for p in participants if p.id != moderator.id]

        subagents: list[SubAgent] = []
        for agent in specialists:
            sandbox = self.sandbox_mgr.get_sandbox(session.id, agent)
            tools = build_agent_toolset(
                agent=agent,
                sandbox=sandbox,
                shared_board=shared_board,
                skill_registry=self.skill_registry,
                external_source_mgr=self.external_source_mgr,
            )
            model_cfg = self.settings.resolve_model(
                agent.model_tier,
                model_override=agent.model_override,
                base_url_override=agent.base_url_override,
            )
            model = self.da_runtime._chat_model_factory(model_cfg, agent)
            backend = LocalShellBackend(
                root_dir=str(sandbox.workspace_dir),
                virtual_mode=False,
                inherit_env=True,
            )
            middleware: list[Any] = []
            if agent.permission_mode == "readonly":
                middleware.append(
                    FilesystemMiddleware(backend=backend, tools=["ls", "read_file", "glob", "grep"])
                )
            sub_spec: SubAgent = {
                "name": agent.id,
                "description": f"{agent.name} ({agent.title or agent.stance}): {agent.description}",
                "system_prompt": agent.system_prompt,
                "model": model,
                "tools": [t.to_langchain_tool() for t in tools],
            }
            if middleware:
                sub_spec["middleware"] = middleware
            subagents.append(sub_spec)

        sup_sandbox = self.sandbox_mgr.get_sandbox(session.id, moderator)
        sup_tools = build_agent_toolset(
            agent=moderator,
            sandbox=sup_sandbox,
            shared_board=shared_board,
            skill_registry=self.skill_registry,
            external_source_mgr=self.external_source_mgr,
        )
        sup_model_cfg = self.settings.resolve_model(
            moderator.model_tier,
            model_override=moderator.model_override,
            base_url_override=moderator.base_url_override,
        )
        sup_model = self.da_runtime._chat_model_factory(sup_model_cfg, moderator)
        sup_prompt = (
            f"{moderator.system_prompt}\n\n"
            "你当前处于 DeepAgents Supervisor 模式，可通过 `task` 工具将任务并行或串行委派给子专家，"
            "并务必安排验证类专家对产出进行交叉核验后再向用户输出最终总结。"
        )
        compiled = create_deep_agent(
            model=sup_model,
            system_prompt=sup_prompt,
            tools=[t.to_langchain_tool() for t in sup_tools],
            subagents=subagents,
            checkpointer=self.da_runtime._get_checkpointer(),
            backend=LocalShellBackend(
                root_dir=str(sup_sandbox.workspace_dir),
                virtual_mode=False,
                inherit_env=True,
            ),
            name=f"supervisor_{moderator.id}",
        )

        loop = asyncio.get_running_loop()
        traces: list[ToolTrace] = []
        outputs: list[str] = []

        def _push(event: dict[str, Any]) -> None:
            fut = asyncio.run_coroutine_threadsafe(emit(event), loop)
            try:
                fut.result(timeout=5.0)
            except Exception:
                pass

        def _execute_sync() -> None:
            for update in compiled.stream(
                {"messages": [HumanMessage(content=session.goal)]},
                config={"configurable": {"thread_id": f"{session.id}:supervisor"}},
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
                        mtype = type(msg).__name__
                        if mtype == "AIMessage":
                            for tc in getattr(msg, "tool_calls", None) or []:
                                tname = tc.get("name", "task") if isinstance(tc, dict) else getattr(tc, "name", "task")
                                targs = tc.get("args", {}) if isinstance(tc, dict) else getattr(tc, "args", {})
                                _push(
                                    {
                                        "type": "tool_call",
                                        "session_id": session.id,
                                        "round_num": 1,
                                        "agent_id": moderator.id,
                                        "agent_name": moderator.name,
                                        "runtime": "deepagents_supervisor",
                                        "tool_name": str(tname),
                                        "arguments": targs if isinstance(targs, dict) else {"raw": str(targs)},
                                    }
                                )
                            text = _content_to_text(getattr(msg, "content", ""))
                            if text.strip():
                                outputs.append(text)
                                _push(
                                    {
                                        "type": "token_delta",
                                        "session_id": session.id,
                                        "round_num": 1,
                                        "phase": "supervisor",
                                        "agent_id": moderator.id,
                                        "agent_name": moderator.name,
                                        "runtime": "deepagents_supervisor",
                                        "delta": text,
                                    }
                                )
                        elif mtype == "ToolMessage":
                            tname = str(getattr(msg, "name", None) or "task")
                            content_str = _content_to_text(getattr(msg, "content", ""))
                            traces.append(
                                ToolTrace(
                                    session_id=session.id,
                                    agent_id=moderator.id,
                                    runtime="deepagents_supervisor",
                                    tool_name=tname,
                                    arguments={},
                                    output=content_str[:4000],
                                    success=True,
                                    duration_ms=0,
                                )
                            )

        await asyncio.to_thread(_execute_sync)

        final_text = outputs[-1].strip() if outputs else "DeepAgents Supervisor 执行完成。"
        msg = SessionMessage(
            session_id=session.id,
            round_num=1,
            phase="supervisor_synthesis",
            sender_type="agent",
            sender_id=moderator.id,
            sender_name=moderator.name,
            sender_avatar=moderator.avatar,
            sender_color=moderator.color,
            runtime_used="deepagents_supervisor",
            model_used=sup_model_cfg.model_name or moderator.model_tier,
            content=final_text,
            tool_traces=traces,
        )
        return [msg], final_text
