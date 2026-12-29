"""Core Multi-Agent Discussion & Cross-Verification Orchestrator."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from multi_agents.config import AppSettings
from multi_agents.knowledge.manager import KnowledgeBaseManager
from multi_agents.models import (
    AgentProfile,
    HumanInterjectRequest,
    RuntimeKind,
    SessionMessage,
    SessionRecord,
    VerificationRecord,
)
from multi_agents.orchestrator.synthesis import (
    SYNTHESIS_OUTPUT_INSTRUCTION,
    build_discussion_conclusion,
)
from multi_agents.orchestrator.verification import evaluate_consensus, parse_verification_blocks
from multi_agents.persistence.base import SessionStore
from multi_agents.runtimes.base import AgentRuntime, TurnContext, extract_mentions
from multi_agents.runtimes.deepagents_runtime import DeepAgentsRuntime
from multi_agents.runtimes.deepagents_supervisor import DeepAgentsSupervisorRunner
from multi_agents.runtimes.native_openai import NativeOpenAIRuntime
from multi_agents.sandbox.board import SharedBoard
from multi_agents.sandbox.environment import SandboxManager
from multi_agents.sandbox.project_mount import ProjectMount
from multi_agents.skills.external_sources import ExternalSourceManager
from multi_agents.skills.registry import SkillRegistry
from multi_agents.skills.tool_loader import build_agent_toolset

logger = logging.getLogger("multi_agents.orchestrator")


class DiscussionOrchestrator:
    """Drives multi-round inter-agent discussions, cross-verification gates, SSE streaming & HITL."""

    def __init__(
        self,
        *,
        settings: AppSettings,
        store: SessionStore,
        sandbox_mgr: SandboxManager,
        skill_registry: SkillRegistry,
        external_source_mgr: ExternalSourceManager,
        kb_manager: KnowledgeBaseManager | None = None,
        native_runtime: AgentRuntime | None = None,
        deepagents_runtime: DeepAgentsRuntime | None = None,
    ) -> None:
        self.settings = settings
        self.store = store
        self.sandbox_mgr = sandbox_mgr
        self.skill_registry = skill_registry
        self.external_source_mgr = external_source_mgr
        self.kb_manager = kb_manager
        self.runtimes: dict[str, AgentRuntime] = {
            "native_openai": native_runtime or NativeOpenAIRuntime(settings),
            "deepagents": deepagents_runtime or DeepAgentsRuntime(settings),
        }
        self._da_supervisor = DeepAgentsSupervisorRunner(
            settings=settings,
            deepagents_runtime=self.runtimes["deepagents"],  # type: ignore[arg-type]
            sandbox_mgr=sandbox_mgr,
            skill_registry=skill_registry,
            external_source_mgr=external_source_mgr,
        )
        self.autonomous_runner: Any | None = None
        self._tasks: dict[str, asyncio.Task[Any]] = {}
        self._cancel_events: dict[str, asyncio.Event] = {}
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = {}

    # -- SSE Event Bus --
    def subscribe(self, session_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=500)
        self._subscribers.setdefault(session_id, set()).add(queue)
        return queue

    def unsubscribe(self, session_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        subs = self._subscribers.get(session_id)
        if subs:
            subs.discard(queue)
            if not subs:
                self._subscribers.pop(session_id, None)

    async def publish_event(self, session_id: str, event: dict[str, Any]) -> None:
        subs = list(self._subscribers.get(session_id, ()))
        for queue in subs:
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                pass

    # -- Runtime & Participant Resolution --
    def resolve_agent_runtime_name(
        self, session: SessionRecord, agent: AgentProfile
    ) -> RuntimeKind:
        if agent.id in session.agent_runtime_overrides:
            return session.agent_runtime_overrides[agent.id]
        if agent.runtime in ("native_openai", "deepagents"):
            return agent.runtime
        if session.runtime_strategy == "hybrid":
            if agent.stance in {"builder", "researcher"} or agent.permission_mode == "shell_exec":
                return "deepagents"
            return "native_openai"
        if session.runtime_strategy in ("native_openai", "deepagents"):
            return session.runtime_strategy
        return session.default_runtime

    def get_session_agent_map(self, session: SessionRecord) -> dict[str, AgentProfile]:
        mapping: dict[str, AgentProfile] = {a.id: a for a in self.store.list_agents()}
        for dyn in session.dynamic_roles:
            mapping[dyn.id] = dyn
        return mapping

    def _resolve_participants(self, session: SessionRecord) -> list[AgentProfile]:
        agent_map = self.get_session_agent_map(session)
        participants: list[AgentProfile] = []
        for aid in session.agent_ids:
            agent = agent_map.get(aid)
            if agent is not None:
                participants.append(agent)
        if not participants:
            participants = list(agent_map.values())[:4]
        return participants

    def apply_synthesis(
        self,
        *,
        session: SessionRecord,
        raw_summary: str,
        synthesizer: AgentProfile,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
    ) -> None:
        session.final_summary, session.conclusion = build_discussion_conclusion(
            session=session,
            raw_summary=raw_summary,
            synthesizer=synthesizer,
            participants=[synthesizer, *participants],
            verifications=self.store.list_verifications(session.id),
            board_files=shared_board.list_entries(),
        )
        self.store.update_session(session)

    def is_running(self, session_id: str) -> bool:
        task = self._tasks.get(session_id)
        return task is not None and not task.done()

    def start_session_background(
        self, session_id: str, *, resume_rounds: int | None = None, focus_agent_ids: list[str] | None = None
    ) -> asyncio.Task[Any]:
        if self.is_running(session_id):
            return self._tasks[session_id]
        cancel_event = asyncio.Event()
        self._cancel_events[session_id] = cancel_event
        task = asyncio.create_task(
            self.run_session(
                session_id,
                cancel_event=cancel_event,
                resume_rounds=resume_rounds,
                focus_agent_ids=focus_agent_ids,
            )
        )
        self._tasks[session_id] = task
        return task

    async def stop_session(self, session_id: str) -> SessionRecord | None:
        cancel = self._cancel_events.get(session_id)
        if cancel:
            cancel.set()
        session = self.store.get_session(session_id)
        if session is None:
            return None
        if session.status == "running":
            session.status = "stopped"
            self.store.update_session(session)
            await self.publish_event(
                session_id,
                {"type": "session_status", "session_id": session_id, "status": "stopped"},
            )
        return session

    async def interject_human(
        self, session_id: str, req: HumanInterjectRequest
    ) -> SessionMessage:
        session = self.store.get_session(session_id)
        if session is None:
            raise KeyError(f"Session '{session_id}' not found.")

        participants = self._resolve_participants(session)
        mentioned = extract_mentions(req.content, [p.id for p in participants])
        targets = list(dict.fromkeys([*req.target_agent_ids, *mentioned]))

        human_msg = SessionMessage(
            session_id=session_id,
            round_num=session.current_round,
            phase="human_interjection",
            sender_type="human",
            sender_id="human",
            sender_name="人类仲裁者",
            sender_avatar="🧑‍💻",
            sender_color="#0f172a",
            content=req.content,
            mentions=targets,
        )
        self.store.add_message(human_msg)
        await self.publish_event(
            session_id,
            {"type": "message", "session_id": session_id, "message": human_msg.model_dump()},
        )

        if req.resume_discussion and not self.is_running(session_id):
            session.max_rounds = max(session.max_rounds, session.current_round + req.additional_rounds)
            session.status = "idle"
            self.store.update_session(session)
            self.start_session_background(
                session_id,
                resume_rounds=req.additional_rounds,
                focus_agent_ids=targets or None,
            )
        return human_msg

    # -- Core Execution Loop --
    async def run_session(
        self,
        session_id: str,
        *,
        cancel_event: asyncio.Event | None = None,
        resume_rounds: int | None = None,
        focus_agent_ids: list[str] | None = None,
    ) -> SessionRecord:
        session = self.store.get_session(session_id)
        if session is None:
            raise KeyError(f"Session '{session_id}' not found.")

        cancel = cancel_event or self._cancel_events.setdefault(session_id, asyncio.Event())
        if session.mode == "autonomous_plan":
            if self.autonomous_runner is None or session.plan is None:
                raise RuntimeError("自治计划模式需要先确认执行计划。")
            return await self.autonomous_runner.execute_session(
                session_id,
                max_cycles=session.max_rounds,
                cancel_event=cancel,
            )
        participants = self._resolve_participants(session)
        shared_board = SharedBoard(self.store.session_dir(session_id))

        session.status = "running"
        session.error_message = None
        self.store.update_session(session)
        await self.publish_event(
            session_id,
            {
                "type": "session_status",
                "session_id": session_id,
                "status": "running",
                "mode": session.mode,
                "current_round": session.current_round,
            },
        )

        try:
            if session.mode == "deepagents_supervisor":
                await self._run_deepagents_supervisor(session, participants, shared_board, cancel)
            elif session.mode == "roundtable_debate":
                await self._run_roundtable_debate(
                    session, participants, shared_board, cancel, focus_agent_ids=focus_agent_ids
                )
            elif session.mode == "topic_discussion":
                await self._run_topic_discussion(session, participants, shared_board, cancel)
            elif session.mode == "free_chat":
                await self._run_free_chat(
                    session,
                    participants,
                    shared_board,
                    cancel,
                    max_turns=resume_rounds or session.max_rounds,
                    focus_agent_ids=focus_agent_ids,
                )
            else:
                await self._run_propose_verify(
                    session,
                    participants,
                    shared_board,
                    cancel,
                    focus_agent_ids=focus_agent_ids,
                )

            if cancel.is_set():
                session.status = "stopped"
            else:
                session.status = "completed"
            self.store.update_session(session)
            await self.publish_event(
                session_id,
                {
                    "type": "session_complete",
                    "session_id": session_id,
                    "status": session.status,
                    "consensus_reached": session.consensus_reached,
                    "final_summary": session.final_summary,
                    "conclusion": session.conclusion.model_dump() if session.conclusion else None,
                },
            )
            return session
        except Exception as exc:
            logger.exception("Orchestrator failed on session %s", session_id)
            session.status = "failed"
            session.error_message = f"{type(exc).__name__}: {exc}"
            self.store.update_session(session)
            await self.publish_event(
                session_id,
                {
                    "type": "session_error",
                    "session_id": session_id,
                    "error": session.error_message,
                },
            )
            return session

    async def _execute_agent_turn(
        self,
        *,
        session: SessionRecord,
        agent: AgentProfile,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        round_num: int,
        phase: str,
        instruction: str,
        cancel_event: asyncio.Event,
        topic_id: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> SessionMessage:
        runtime_name = self.resolve_agent_runtime_name(session, agent)
        runtime = self.runtimes[runtime_name]
        sandbox = self.sandbox_mgr.get_sandbox(session.id, agent)
        project_mount = ProjectMount(session.workdir) if session.workdir else None
        tools = build_agent_toolset(
            agent=agent,
            sandbox=sandbox,
            shared_board=shared_board,
            skill_registry=self.skill_registry,
            external_source_mgr=self.external_source_mgr,
            kb_manager=self.kb_manager,
            project_mount=project_mount,
        )
        mounted_skills = [
            sk for sid in agent.skills if (sk := self.skill_registry.get_skill(sid)) is not None
        ]
        kb_hits: list[dict[str, Any]] = []
        if self.kb_manager is not None:
            try:
                kb_hits = self.kb_manager.search(
                    session.goal,
                    allowed_kb_ids=agent.knowledge_bases or None,
                    top_k=3,
                    min_score=6.0,
                )
            except Exception:
                kb_hits = []
        transcript = self.store.list_messages(session.id)

        await self.publish_event(
            session.id,
            {
                "type": "turn_start",
                "session_id": session.id,
                "round_num": round_num,
                "phase": phase,
                "agent_id": agent.id,
                "agent_name": agent.name,
                "agent_avatar": agent.avatar,
                "runtime": runtime_name,
                **({"topic_id": topic_id} if topic_id else {}),
            },
        )

        ctx = TurnContext(
            session=session,
            round_num=round_num,
            phase=phase,
            instruction=instruction,
            transcript=transcript,
            participants=participants,
            sandbox=sandbox,
            shared_board=shared_board,
            tools=tools,
            mounted_skills=mounted_skills,
            kb_context_hits=kb_hits,
            max_tool_steps=session.max_tool_steps,
        )

        async def _emit(ev: dict[str, Any]) -> None:
            if topic_id:
                ev = {**ev, "topic_id": topic_id}
            await self.publish_event(session.id, ev)

        result = await runtime.run_turn(agent, ctx, _emit, cancel_event)

        message_metadata = dict(metadata or {})
        if topic_id:
            message_metadata["topic_id"] = topic_id
        msg = SessionMessage(
            session_id=session.id,
            round_num=round_num,
            phase=phase,
            sender_type="agent",
            sender_id=agent.id,
            sender_name=agent.name,
            sender_avatar=agent.avatar,
            sender_color=agent.color,
            runtime_used=result.runtime_used,
            model_used=result.model_used,
            content=result.content,
            mentions=result.mentions,
            tool_traces=result.tool_traces,
            metadata=message_metadata,
        )
        self.store.add_message(msg)
        await self.publish_event(
            session.id,
            {
                "type": "message",
                "session_id": session.id,
                "message": msg.model_dump(),
                **({"topic_id": topic_id} if topic_id else {}),
            },
        )
        return msg

    async def _run_parallel_turns(
        self,
        *,
        session: SessionRecord,
        agents: list[AgentProfile],
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        round_num: int,
        phase: str,
        instruction_fn,
        cancel_event: asyncio.Event,
        topic_id: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> list[SessionMessage]:
        if not agents or cancel_event.is_set():
            return []
        tasks = [
            self._execute_agent_turn(
                session=session,
                agent=agent,
                participants=participants,
                shared_board=shared_board,
                round_num=round_num,
                phase=phase,
                instruction=instruction_fn(agent),
                cancel_event=cancel_event,
                topic_id=topic_id,
                metadata=metadata,
            )
            for agent in agents
        ]
        return list(await asyncio.gather(*tasks))

    def _split_roles(
        self, participants: list[AgentProfile]
    ) -> tuple[list[AgentProfile], list[AgentProfile], AgentProfile | None]:
        moderator = next((p for p in participants if p.stance == "moderator"), None)
        non_mod = [p for p in participants if moderator is None or p.id != moderator.id]
        verifiers = [p for p in non_mod if p.stance == "verifier"]
        proposers = [p for p in non_mod if p.stance != "verifier"]

        if not proposers and non_mod:
            proposers = [non_mod[0]]
            verifiers = non_mod[1:]
        if not verifiers and len(proposers) > 1:
            verifiers = [proposers[-1]]
            proposers = proposers[:-1]
        return proposers, verifiers, moderator

    async def _record_verifications(
        self,
        session: SessionRecord,
        round_num: int,
        verifier_messages: list[tuple[AgentProfile, SessionMessage]],
        fallback_target: str,
    ) -> list[VerificationRecord]:
        round_verifications: list[VerificationRecord] = []
        for verifier, msg in verifier_messages:
            recs = parse_verification_blocks(
                session_id=session.id,
                round_num=round_num,
                verifier=verifier,
                text=msg.content,
                message_id=msg.id,
                fallback_target=fallback_target,
            )
            for rec in recs:
                self.store.add_verification(rec)
                round_verifications.append(rec)
                await self.publish_event(
                    session.id,
                    {"type": "verification", "session_id": session.id, "verification": rec.model_dump()},
                )
        return round_verifications

    async def _run_propose_verify(
        self,
        session: SessionRecord,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        cancel_event: asyncio.Event,
        *,
        focus_agent_ids: list[str] | None = None,
    ) -> None:
        proposers, verifiers, moderator = self._split_roles(participants)
        target_label = proposers[0].id if proposers else "all"
        blocking_issues: list[str] = []

        # Reserve final step for moderator synthesis if present
        while session.current_round < session.max_rounds and not cancel_event.is_set():
            # Phase A: Proposal or Revision
            session.current_round += 1
            self.store.update_session(session)

            active_proposers = proposers
            if focus_agent_ids and session.current_round > 1:
                focused = [p for p in participants if p.id in focus_agent_ids]
                if focused:
                    active_proposers = focused
                focus_agent_ids = None

            is_initial = session.current_round == 1
            phase_name = "proposal" if is_initial else "revision"
            issues_block = "\n".join(f"- {item}" for item in blocking_issues)

            await self._run_parallel_turns(
                session=session,
                agents=active_proposers,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase=phase_name,
                instruction_fn=lambda ag: (
                    f"请围绕任务目标提出你的核心方案/实现/调研证据，并将关键草稿或可执行文件发布到共享黑板供验证官核验。"
                    if is_initial
                    else f"请针对以下交叉验证指出的问题或人类新指示进行针对性修订与补充实证，更新共享黑板/产物并逐条说明修复情况：\n{issues_block or '（请结合最新人类指示与讨论内容修订）'}"
                ),
                cancel_event=cancel_event,
            )

            if cancel_event.is_set() or not verifiers or session.current_round >= session.max_rounds:
                break

            # Phase B: Concurrent Cross-Verification
            session.current_round += 1
            self.store.update_session(session)
            ver_msgs = await self._run_parallel_turns(
                session=session,
                agents=verifiers,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="verification",
                instruction_fn=lambda ag: (
                    "请独立审查提案者的最新产出与共享黑板/产物。"
                    "若存在代码或脚本产物且你拥有执行权限，请用 copy_artifact 复制到自身沙箱后运行验证；"
                    "若为文字或事实论断，请核验逻辑与证据来源。末尾务必给出标准 ```verification JSON 区块。"
                ),
                cancel_event=cancel_event,
            )

            round_records = await self._record_verifications(
                session,
                session.current_round,
                list(zip(verifiers, ver_msgs)),
                fallback_target=target_label,
            )
            passed, blocking_issues = evaluate_consensus(round_records)
            if passed:
                session.consensus_reached = True
                self.store.update_session(session)
                break

        # Final Moderator Synthesis
        if not cancel_event.is_set():
            synthesizer = moderator or participants[-1]
            all_verifications = self.store.list_verifications(session.id)
            ver_summary = "\n".join(
                f"- R{v.round_num} {v.verifier_name} -> {v.target_agent}: {v.verdict} (conf={v.confidence:.2f}) — {v.summary}"
                for v in all_verifications
            )
            synth_msg = await self._execute_agent_turn(
                session=session,
                agent=synthesizer,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="synthesis",
                instruction=(
                    "请汇总本次多 Agent 协作与交叉验证的最终交付结论，包含：\n"
                    "1. 核心结论与最终方案\n"
                    "2. 已通过实证验证的依据\n"
                    "3. 尚未完全消解的分歧或风险提示（如有）\n"
                    "4. 带负责角色、依据与状态的行动项\n"
                    f"\n交叉验证摘要：\n{ver_summary or '无'}"
                    + SYNTHESIS_OUTPUT_INSTRUCTION
                ),
                cancel_event=cancel_event,
            )
            self.apply_synthesis(
                session=session,
                raw_summary=synth_msg.content,
                synthesizer=synthesizer,
                participants=participants,
                shared_board=shared_board,
            )

    async def _run_roundtable_debate(
        self,
        session: SessionRecord,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        cancel_event: asyncio.Event,
        *,
        focus_agent_ids: list[str] | None = None,
    ) -> None:
        moderator = next((p for p in participants if p.stance == "moderator"), None)
        panelists = [p for p in participants if moderator is None or p.id != moderator.id]
        if not panelists:
            panelists = participants

        while session.current_round < session.max_rounds and not cancel_event.is_set():
            session.current_round += 1
            self.store.update_session(session)
            r = session.current_round

            active = panelists
            if focus_agent_ids:
                subset = [p for p in panelists if p.id in focus_agent_ids]
                if subset:
                    active = subset
                focus_agent_ids = None

            if r == 1:
                phase = "opening_statement"
                instr = lambda ag: "请从你的专业身份与立场出发，发表开场观点、核心论据与初步建议。"
            else:
                phase = "critique"
                instr = lambda ag: (
                    "请阅读其他成员上一轮的发言，进行有针对性的互相讨论、反驳或补充实证（可用 @agent_id 点名回应）。"
                    "如果你是验证类角色或要对关键主张定性，请在文末附带 ```verification JSON 核验区块。"
                )

            msgs = await self._run_parallel_turns(
                session=session,
                agents=active,
                participants=participants,
                shared_board=shared_board,
                round_num=r,
                phase=phase,
                instruction_fn=instr,
                cancel_event=cancel_event,
            )

            # Parse verification verdicts from verifiers or any agent emitting verification JSON
            verifier_pairs = [
                (ag, msg)
                for ag, msg in zip(active, msgs)
                if ag.stance == "verifier" or "```verification" in msg.content.lower()
            ]
            if verifier_pairs and r >= 2:
                recs = await self._record_verifications(session, r, verifier_pairs, fallback_target="all")
                passed, _ = evaluate_consensus(recs)
                if passed:
                    session.consensus_reached = True
                    self.store.update_session(session)
                    break

        if not cancel_event.is_set():
            synthesizer = moderator or panelists[-1]
            synth_msg = await self._execute_agent_turn(
                session=session,
                agent=synthesizer,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="synthesis",
                instruction=(
                    "请作为主持人总结圆桌讨论的共识、主要分歧矩阵以及最终建议行动路线，"
                    "行动项需明确负责角色、依据和状态。" + SYNTHESIS_OUTPUT_INSTRUCTION
                ),
                cancel_event=cancel_event,
            )
            self.apply_synthesis(
                session=session,
                raw_summary=synth_msg.content,
                synthesizer=synthesizer,
                participants=participants,
                shared_board=shared_board,
            )

    async def _run_free_chat(
        self,
        session: SessionRecord,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        cancel_event: asyncio.Event,
        *,
        max_turns: int,
        focus_agent_ids: list[str] | None = None,
    ) -> None:
        by_id = {p.id: p for p in participants}
        queue: list[str] = list(focus_agent_ids or [])
        rr_idx = 0
        turns_executed = 0

        while turns_executed < max_turns and session.current_round < session.max_rounds and not cancel_event.is_set():
            if queue:
                next_id = queue.pop(0)
                speaker = by_id.get(next_id)
                if speaker is None:
                    continue
            else:
                speaker = participants[rr_idx % len(participants)]
                rr_idx += 1

            session.current_round += 1
            turns_executed += 1
            self.store.update_session(session)

            msg = await self._execute_agent_turn(
                session=session,
                agent=speaker,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="free_chat",
                instruction=(
                    "请结合当前讨论自由发言、提出见解或相互验证。若希望指定下一位成员回应，请在回复中使用 @agent_id 点名。"
                ),
                cancel_event=cancel_event,
            )

            if speaker.stance == "verifier" or "```verification" in msg.content.lower():
                await self._record_verifications(
                    session, session.current_round, [(speaker, msg)], fallback_target="all"
                )

            for mentioned_id in msg.mentions:
                if mentioned_id != speaker.id and mentioned_id in by_id and mentioned_id not in queue:
                    queue.append(mentioned_id)

        msgs = self.store.list_messages(session.id)
        if not cancel_event.is_set() and participants:
            synthesizer = next((p for p in participants if p.stance == "moderator"), participants[-1])
            synth_msg = await self._execute_agent_turn(
                session=session,
                agent=synthesizer,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="synthesis",
                instruction=(
                    "自由讨论已结束。请独立汇总结论速览、共识、未决分歧和可执行行动项，"
                    "不要把任何单条发言直接当作全组结论。" + SYNTHESIS_OUTPUT_INSTRUCTION
                ),
                cancel_event=cancel_event,
            )
            self.apply_synthesis(
                session=session,
                raw_summary=synth_msg.content,
                synthesizer=synthesizer,
                participants=participants,
                shared_board=shared_board,
            )
        elif msgs:
            synthesizer = next((p for p in participants if p.stance == "moderator"), participants[-1])
            self.apply_synthesis(
                session=session,
                raw_summary=msgs[-1].content,
                synthesizer=synthesizer,
                participants=participants,
                shared_board=shared_board,
            )

    async def _run_topic_discussion(
        self,
        session: SessionRecord,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        cancel_event: asyncio.Event,
    ) -> None:
        if session.plan is None or not session.plan.topics:
            raise RuntimeError("话题讨论模式需要先确认至少一个话题。")

        global_moderator = next((p for p in participants if p.stance == "moderator"), None)
        for topic in session.plan.topics:
            if topic.status == "completed":
                continue
            if cancel_event.is_set() or session.current_round >= session.max_rounds:
                break

            session.current_round += 1
            topic.status = "in_progress"
            self.store.update_session(session)
            await self.publish_event(
                session.id,
                {
                    "type": "topic_start",
                    "session_id": session.id,
                    "topic_id": topic.id,
                    "topic": topic.model_dump(),
                },
            )

            participant_ids = set(topic.participant_agent_ids)
            panel = [p for p in participants if not participant_ids or p.id in participant_ids]
            if not panel:
                panel = participants
            topic_moderator = next((p for p in panel if p.stance == "moderator"), None) or global_moderator
            speakers = [p for p in panel if topic_moderator is None or p.id != topic_moderator.id] or panel
            topic_metadata = {"topic_id": topic.id, "topic_title": topic.title}
            topic_header = f"### 当前话题 [{topic.id}] {topic.title}\n讨论焦点：{topic.focus}\n"

            await self._run_parallel_turns(
                session=session,
                agents=speakers,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="opening",
                instruction_fn=lambda ag: topic_header + "请从你的专业立场发表开场观点，给出核心论据、风险判断与初步建议。",
                cancel_event=cancel_event,
                topic_id=topic.id,
                metadata=topic_metadata,
            )
            if cancel_event.is_set():
                self.store.update_session(session)
                break

            critique_msgs = await self._run_parallel_turns(
                session=session,
                agents=speakers,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="critique",
                instruction_fn=lambda ag: topic_header + "请针对本话题其他成员的开场观点进行质询、反驳或补充证据，明确指出需要修订之处。",
                cancel_event=cancel_event,
                topic_id=topic.id,
                metadata=topic_metadata,
            )
            if cancel_event.is_set():
                self.store.update_session(session)
                break

            verifier_pairs = [
                (agent, msg)
                for agent, msg in zip(speakers, critique_msgs)
                if agent.stance == "verifier" or "```verification" in msg.content.lower()
            ]
            records = await self._record_verifications(
                session, session.current_round, verifier_pairs, fallback_target="all"
            ) if verifier_pairs else []
            _, blocking_issues = evaluate_consensus(records) if records else (False, [])
            issues_block = "\n".join(f"- {issue}" for issue in blocking_issues) or "- 回应本话题质询中提出的具体异议与证据缺口"

            await self._run_parallel_turns(
                session=session,
                agents=speakers,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="revision",
                instruction_fn=lambda ag: topic_header + "请根据质询意见修订自己的观点，逐项回应异议并收敛建议：\n" + issues_block,
                cancel_event=cancel_event,
                topic_id=topic.id,
                metadata=topic_metadata,
            )
            if cancel_event.is_set():
                self.store.update_session(session)
                break

            synthesizer = topic_moderator or panel[-1]
            convergence_msg = await self._execute_agent_turn(
                session=session,
                agent=synthesizer,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="convergence",
                instruction=(
                    topic_header
                    + "请汇总本话题的开场、质询和修订内容，输出可直接阅读的话题小结，"
                    "明确已形成的共识、仍存分歧、关键证据及后续行动；不要把某一位成员的发言当作全组结论。"
                ),
                cancel_event=cancel_event,
                topic_id=topic.id,
                metadata=topic_metadata,
            )
            if cancel_event.is_set():
                self.store.update_session(session)
                break

            topic.status = "completed"
            topic.summary = convergence_msg.content.strip() or "本话题已完成讨论，未生成额外小结。"
            self.store.update_session(session)
            await self.publish_event(
                session.id,
                {
                    "type": "topic_complete",
                    "session_id": session.id,
                    "topic_id": topic.id,
                    "topic": topic.model_dump(),
                },
            )

        if not cancel_event.is_set() and participants:
            synthesizer = global_moderator or participants[-1]
            topic_digest = "\n".join(
                f"- [{topic.id}] {topic.title} ({topic.status})：{topic.summary or topic.focus}"
                for topic in session.plan.topics
            )
            synth_msg = await self._execute_agent_turn(
                session=session,
                agent=synthesizer,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="synthesis",
                instruction=(
                    "各话题讨论已结束或达到轮次护栏。请跨话题统一归纳最终结论，合并重复共识，"
                    "保留关键分歧与风险，并给出带负责角色、依据和状态的行动项。\n"
                    f"话题状态与小结：\n{topic_digest}"
                    + SYNTHESIS_OUTPUT_INSTRUCTION
                ),
                cancel_event=cancel_event,
            )
            self.apply_synthesis(
                session=session,
                raw_summary=synth_msg.content,
                synthesizer=synthesizer,
                participants=participants,
                shared_board=shared_board,
            )
            session.consensus_reached = all(topic.status == "completed" for topic in session.plan.topics)
            self.store.update_session(session)

    async def _run_deepagents_supervisor(
        self,
        session: SessionRecord,
        participants: list[AgentProfile],
        shared_board: SharedBoard,
        cancel_event: asyncio.Event,
    ) -> None:
        session.current_round = 1
        self.store.update_session(session)

        async def _emit(ev: dict[str, Any]) -> None:
            await self.publish_event(session.id, ev)

        msgs, final_text = await self._da_supervisor.run_session(
            session=session,
            participants=participants,
            shared_board=shared_board,
            emit=_emit,
            cancel_event=cancel_event,
        )
        for msg in msgs:
            self.store.add_message(msg)
            await self.publish_event(
                session.id,
                {"type": "message", "session_id": session.id, "message": msg.model_dump()},
            )
        synthesizer = next((p for p in participants if p.stance == "moderator"), participants[-1])
        self.apply_synthesis(
            session=session,
            raw_summary=final_text,
            synthesizer=synthesizer,
            participants=participants,
            shared_board=shared_board,
        )
        session.consensus_reached = True
        self.store.update_session(session)
