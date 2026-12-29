"""Autonomous long-running multi-agent execution engine with milestones, dynamic roles, and resume."""

from __future__ import annotations

import asyncio
import logging
import shutil
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

import yaml

from multi_agents.config import AppSettings
from multi_agents.knowledge.manager import KnowledgeBaseManager
from multi_agents.models import (
    AgentProfile,
    ExecutionPlan,
    MilestoneSpec,
    RuntimeStrategy,
    SessionRecord,
)
from multi_agents.orchestrator.engine import DiscussionOrchestrator
from multi_agents.orchestrator.planner import MetaPlanner
from multi_agents.orchestrator.synthesis import SYNTHESIS_OUTPUT_INSTRUCTION
from multi_agents.orchestrator.verification import evaluate_consensus
from multi_agents.persistence.base import SessionStore, render_session_markdown
from multi_agents.sandbox.board import SharedBoard
from multi_agents.sandbox.project_mount import ProjectMount
from multi_agents.skills.external_sources import ExternalSourceManager
from multi_agents.skills.registry import SkillRegistry

logger = logging.getLogger("multi_agents.autonomous")
EventHook = Callable[[dict[str, Any]], Awaitable[None]]


def load_roles_file(roles_file: str | Path) -> list[AgentProfile]:
    """Load custom agent roles from a YAML or JSON file (e.g. --roles-file team.yaml)."""
    path = Path(roles_file).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Roles file not found: {roles_file}")
    parsed = yaml.safe_load(path.read_text(encoding="utf-8"))
    raw_list = parsed.get("agents", []) if isinstance(parsed, dict) else parsed
    if not isinstance(raw_list, list):
        raise ValueError("Roles file must contain an 'agents' list or top-level array.")
    return [AgentProfile.model_validate({**item, "is_builtin": False}) for item in raw_list]


class AutonomousRunner:
    """Executes complex goals continuously across milestones with dynamic role design & checkpoint resume."""

    def __init__(
        self,
        *,
        settings: AppSettings,
        store: SessionStore,
        orchestrator: DiscussionOrchestrator,
        planner: MetaPlanner,
        skill_registry: SkillRegistry,
        external_source_mgr: ExternalSourceManager,
        kb_manager: KnowledgeBaseManager,
    ) -> None:
        self.settings = settings
        self.store = store
        self.orchestrator = orchestrator
        self.planner = planner
        self.skill_registry = skill_registry
        self.external_source_mgr = external_source_mgr
        self.kb_manager = kb_manager

    async def prepare_session(
        self,
        *,
        goal: str,
        title: str | None = None,
        runtime_strategy: RuntimeStrategy = "hybrid",
        workdir: str | None = None,
        output_dir: str | None = None,
        apply_verified: bool = False,
        roles_file: str | None = None,
        max_cycles: int = 30,
        max_tool_steps: int = 10,
        max_milestones: int = 5,
    ) -> SessionRecord:
        """Create a planned autonomous session with dynamically designed roles and milestones."""
        existing_agents = self.store.list_agents()
        extra_roles: list[AgentProfile] = []
        if roles_file:
            extra_roles = load_roles_file(roles_file)

        merged_map = {a.id: a for a in existing_agents}
        for r in extra_roles:
            merged_map[r.id] = r
        available_agents = list(merged_map.values())

        approved_ext_tools = [
            t.name for t in self.external_source_mgr.list_external_tools() if t.status == "approved"
        ]
        resolved_workdir = str(Path(workdir).expanduser().resolve()) if workdir else None
        resolved_output = str(Path(output_dir).expanduser().resolve()) if output_dir else None

        plan, dynamic_roles = await self.planner.create_plan(
            goal=goal,
            existing_agents=available_agents,
            skills=self.skill_registry.list_skills(),
            knowledge_bases=self.kb_manager.list_kbs(),
            approved_external_tools=approved_ext_tools,
            workdir=resolved_workdir,
            max_milestones=max_milestones,
        )

        # Merge roles-file custom roles + Meta-Planner dynamic roles into session.dynamic_roles
        session_dyn_map = {r.id: r for r in extra_roles}
        for dr in dynamic_roles:
            session_dyn_map[dr.id] = dr
        all_dynamic = list(session_dyn_map.values())

        # Collect all participating agent IDs referenced across milestones + moderator
        agent_ids: list[str] = []
        for m in plan.milestones:
            for aid in [*m.assigned_agent_ids, *m.verifier_agent_ids]:
                if aid not in agent_ids:
                    agent_ids.append(aid)
        if "moderator" in merged_map and "moderator" not in agent_ids:
            agent_ids.append("moderator")

        default_rt = "deepagents" if runtime_strategy == "deepagents" else "native_openai"
        session = SessionRecord(
            title=(title or goal.strip().splitlines()[0][:64]).strip() or "自治长任务",
            goal=goal,
            mode="autonomous_plan",
            default_runtime=default_rt,
            runtime_strategy=runtime_strategy,
            status="idle",
            agent_ids=agent_ids,
            max_rounds=max_cycles,
            max_tool_steps=max_tool_steps,
            workdir=resolved_workdir,
            output_dir=resolved_output,
            apply_verified=apply_verified,
            plan=plan,
            dynamic_roles=all_dynamic,
        )
        self.store.create_session(session)
        return session

    async def add_dynamic_role_to_session(
        self, session_id: str, description: str
    ) -> AgentProfile:
        session = self.store.get_session(session_id)
        if session is None:
            raise KeyError(f"Session '{session_id}' not found.")
        agent_map = self.orchestrator.get_session_agent_map(session)
        approved_ext = [
            t.name for t in self.external_source_mgr.list_external_tools() if t.status == "approved"
        ]
        role = await self.planner.design_single_role(
            description=description,
            existing_ids=set(agent_map.keys()),
            skills=self.skill_registry.list_skills(),
            approved_external_tools=approved_ext,
        )
        session.dynamic_roles.append(role)
        if role.id not in session.agent_ids:
            session.agent_ids.append(role.id)
        # Attach to current active/pending milestone automatically
        if session.plan:
            target_ms = next((m for m in session.plan.milestones if m.status != "completed"), None)
            if target_ms:
                if role.stance == "verifier":
                    target_ms.verifier_agent_ids.append(role.id)
                else:
                    target_ms.assigned_agent_ids.append(role.id)
        self.store.update_session(session)
        return role

    def promote_dynamic_role(self, session_id: str, agent_id: str) -> AgentProfile:
        """Promote a session's dynamically synthesized role into the permanent Agent library."""
        session = self.store.get_session(session_id)
        if session is None:
            raise KeyError(f"Session '{session_id}' not found.")
        role = next((r for r in session.dynamic_roles if r.id == agent_id), None)
        if role is None:
            raise KeyError(f"Dynamic role '{agent_id}' not found in session '{session_id}'.")
        return self.store.upsert_agent(role)

    async def execute_session(
        self,
        session_id: str,
        *,
        max_cycles: int | None = None,
        max_minutes: float = 60.0,
        stall_threshold: int = 3,
        max_replans_per_milestone: int = 2,
        cancel_event: asyncio.Event | None = None,
        on_event: EventHook | None = None,
    ) -> SessionRecord:
        """Run (or resume) an autonomous session until all milestones pass verification or a guardrail pauses it."""
        session = self.store.get_session(session_id)
        if session is None:
            raise KeyError(f"Session '{session_id}' not found.")
        if session.plan is None:
            # Generate plan lazily if resuming an older non-planned session
            plan, dyn_roles = await self.planner.create_plan(
                goal=session.goal,
                existing_agents=list(self.orchestrator.get_session_agent_map(session).values()),
                skills=self.skill_registry.list_skills(),
                knowledge_bases=self.kb_manager.list_kbs(),
                workdir=session.workdir,
            )
            session.plan = plan
            session.dynamic_roles.extend(dyn_roles)
            self.store.update_session(session)

        cancel = cancel_event or asyncio.Event()
        effective_max_cycles = session.max_rounds if max_cycles is None else max_cycles
        deadline = (time.monotonic() + max_minutes * 60.0) if max_minutes and max_minutes > 0 else None
        shared_board = SharedBoard(self.store.session_dir(session_id))

        # Subscribe to orchestrator events to forward to CLI callback
        queue = self.orchestrator.subscribe(session_id)
        forwarder_task: asyncio.Task[Any] | None = None
        stop_forward = asyncio.Event()

        async def _forward_loop() -> None:
            while not stop_forward.is_set() or not queue.empty():
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=0.2)
                    if on_event:
                        await on_event(ev)
                except asyncio.TimeoutError:
                    continue

        if on_event:
            forwarder_task = asyncio.create_task(_forward_loop())

        async def _emit(ev: dict[str, Any]) -> None:
            await self.orchestrator.publish_event(session_id, ev)

        session.status = "running"
        session.error_message = None
        self.store.update_session(session)
        await _emit({"type": "session_status", "session_id": session_id, "status": "running"})

        cycles_run = 0
        replan_counts: dict[str, int] = {}

        try:
            assert session.plan is not None
            for milestone in session.plan.milestones:
                if milestone.status == "completed":
                    continue
                if cancel.is_set():
                    break

                milestone.status = "in_progress"
                self.store.update_session(session)
                await _emit(
                    {
                        "type": "milestone_start",
                        "session_id": session_id,
                        "milestone": milestone.model_dump(),
                    }
                )

                blocking_issues: list[str] = []

                while milestone.status != "completed" and not cancel.is_set():
                    if effective_max_cycles > 0 and cycles_run >= effective_max_cycles:
                        session.status = "paused"
                        session.error_message = f"达到周期上限 ({effective_max_cycles})，已保存断点，可用 mas resume {session_id} 续跑。"
                        self.store.update_session(session)
                        await _emit({"type": "session_paused", "session_id": session_id, "reason": session.error_message})
                        return session

                    if deadline is not None and time.monotonic() >= deadline:
                        session.status = "paused"
                        session.error_message = f"达到时长上限 ({max_minutes} 分钟)，已保存断点，可用 mas resume {session_id} 续跑。"
                        self.store.update_session(session)
                        await _emit({"type": "session_paused", "session_id": session_id, "reason": session.error_message})
                        return session

                    agent_map = self.orchestrator.get_session_agent_map(session)
                    participants = self.orchestrator._resolve_participants(session)
                    exec_agents = [agent_map[aid] for aid in milestone.assigned_agent_ids if aid in agent_map]
                    ver_agents = [agent_map[aid] for aid in milestone.verifier_agent_ids if aid in agent_map]
                    if not exec_agents:
                        exec_agents = participants[:1]
                    if not ver_agents:
                        ver_agents = [p for p in participants if p.id not in {a.id for a in exec_agents}][:1] or participants[-1:]

                    # Step A: Execute or Revise milestone
                    cycles_run += 1
                    milestone.attempts += 1
                    session.current_round += 1
                    self.store.update_session(session)

                    criteria_md = "\n".join(f"- {c}" for c in milestone.acceptance_criteria)
                    deliverables_md = ", ".join(milestone.expected_deliverables) or "按需产出笔记或代码"
                    issues_md = "\n".join(f"- {i}" for i in blocking_issues)

                    is_retry = milestone.attempts > 1
                    phase_label = f"{milestone.id}:{'revision' if is_retry else 'execute'}"
                    exec_instr = (
                        f"### 当前里程碑 [{milestone.id}] {milestone.title}\n"
                        f"- 目标：{milestone.objective}\n"
                        f"- 期望交付物：{deliverables_md}\n"
                        f"- 验收标准：\n{criteria_md}\n\n"
                        + (
                            f"上一轮交叉验证未通过，请针对以下阻塞问题逐条修复并补充实证，更新共享黑板/产物：\n{issues_md}"
                            if is_retry and blocking_issues
                            else "请优先利用外部知识库（kb_search）、目标项目上下文（如有）和独立沙箱完成本阶段任务，并将关键产出发布到共享黑板或产物区供验证官独立核验。"
                        )
                    )

                    await self.orchestrator._run_parallel_turns(
                        session=session,
                        agents=exec_agents,
                        participants=participants,
                        shared_board=shared_board,
                        round_num=session.current_round,
                        phase=phase_label,
                        instruction_fn=lambda ag: exec_instr,
                        cancel_event=cancel,
                    )
                    if cancel.is_set():
                        break

                    # Step B: Independent Cross-Verification against Milestone Acceptance Criteria
                    cycles_run += 1
                    session.current_round += 1
                    self.store.update_session(session)

                    ver_instr = (
                        f"### 独立实证验收 [{milestone.id}] {milestone.title}\n"
                        f"请逐条核验以下验收标准：\n{criteria_md}\n\n"
                        "若本阶段包含代码/脚本产物且你拥有执行权限，请使用 copy_artifact 拉取到你的独立沙箱运行验证；"
                        "若为方案/调研结论，请核查共享黑板与知识库/来源一致性。文末必须给出标准 ```verification JSON 区块。"
                    )
                    ver_msgs = await self.orchestrator._run_parallel_turns(
                        session=session,
                        agents=ver_agents,
                        participants=participants,
                        shared_board=shared_board,
                        round_num=session.current_round,
                        phase=f"{milestone.id}:verify",
                        instruction_fn=lambda ag: ver_instr,
                        cancel_event=cancel,
                    )
                    if cancel.is_set():
                        break

                    target_id = exec_agents[0].id if exec_agents else "all"
                    records = await self.orchestrator._record_verifications(
                        session,
                        session.current_round,
                        list(zip(ver_agents, ver_msgs)),
                        fallback_target=target_id,
                    )
                    passed, blocking_issues = evaluate_consensus(records)

                    if passed:
                        milestone.status = "completed"
                        milestone.stall_count = 0
                        milestone.summary = records[-1].summary if records else "验收通过"
                        self.store.update_session(session)
                        await _emit(
                            {
                                "type": "milestone_complete",
                                "session_id": session_id,
                                "milestone": milestone.model_dump(),
                            }
                        )
                        break

                    milestone.stall_count += 1
                    self.store.update_session(session)

                    if milestone.stall_count >= stall_threshold:
                        used_replans = replan_counts.get(milestone.id, 0)
                        if used_replans < max_replans_per_milestone:
                            replan_counts[milestone.id] = used_replans + 1
                            approved_ext = [
                                t.name
                                for t in self.external_source_mgr.list_external_tools()
                                if t.status == "approved"
                            ]
                            _, new_role, action_summary = await self.planner.replan_on_stall(
                                plan=session.plan,
                                stalled_milestone=milestone,
                                blocking_issues=blocking_issues,
                                all_agents=list(agent_map.values()),
                                skills=self.skill_registry.list_skills(),
                                approved_external_tools=approved_ext,
                            )
                            milestone.stall_count = 0
                            if new_role is not None:
                                session.dynamic_roles.append(new_role)
                                if new_role.id not in session.agent_ids:
                                    session.agent_ids.append(new_role.id)
                            self.store.update_session(session)
                            await _emit(
                                {
                                    "type": "plan_updated",
                                    "session_id": session_id,
                                    "milestone_id": milestone.id,
                                    "summary": action_summary,
                                    "new_role": new_role.model_dump() if new_role else None,
                                }
                            )
                        else:
                            milestone.status = "blocked"
                            session.status = "paused"
                            session.error_message = (
                                f"里程碑 [{milestone.id}] 经重规划后仍连续验证未通过，已暂停等待人工干预（/steer 或 mas resume {session_id}）。"
                            )
                            self.store.update_session(session)
                            await _emit(
                                {
                                    "type": "session_paused",
                                    "session_id": session_id,
                                    "reason": session.error_message,
                                }
                            )
                            return session

            if cancel.is_set():
                session.status = "paused"
                session.error_message = f"用户中断，已保存断点，可用 mas resume {session_id} 从当前里程碑无损续跑。"
                self.store.update_session(session)
                await _emit({"type": "session_paused", "session_id": session_id, "reason": session.error_message})
                return session

            # All milestones completed -> Final Synthesis & Deliverables Packaging
            agent_map = self.orchestrator.get_session_agent_map(session)
            participants = self.orchestrator._resolve_participants(session)
            synthesizer = agent_map.get("moderator") or participants[-1]
            ms_summary = "\n".join(
                f"- [{m.id}] {m.title}: {m.status} ({m.summary or 'ok'})"
                for m in session.plan.milestones
            )
            synth_msg = await self.orchestrator._execute_agent_turn(
                session=session,
                agent=synthesizer,
                participants=participants,
                shared_board=shared_board,
                round_num=session.current_round,
                phase="final_synthesis",
                instruction=(
                    "全部里程碑均已通过独立实证验收！请输出最终完整交付总报告，包含：\n"
                    "1. 核心目标达成总结\n"
                    "2. 各里程碑关键产出与实证依据\n"
                    "3. 交付文件清单与后续使用建议\n"
                    "4. 带负责角色、依据和状态的行动项\n\n"
                    f"里程碑完成概览：\n{ms_summary}"
                    + SYNTHESIS_OUTPUT_INSTRUCTION
                ),
                cancel_event=cancel,
            )

            self.orchestrator.apply_synthesis(
                session=session,
                raw_summary=synth_msg.content,
                synthesizer=synthesizer,
                participants=participants,
                shared_board=shared_board,
            )
            session.consensus_reached = True
            session.status = "completed"
            session.deliverables = self._collect_deliverables(session, shared_board)
            self.store.update_session(session)

            await _emit(
                {
                    "type": "session_complete",
                    "session_id": session_id,
                    "status": "completed",
                    "consensus_reached": True,
                    "deliverables": session.deliverables,
                    "final_summary": session.final_summary,
                    "conclusion": session.conclusion.model_dump() if session.conclusion else None,
                }
            )
            return session
        except Exception as exc:
            logger.exception("AutonomousRunner failed on session %s", session_id)
            session.status = "failed"
            session.error_message = f"{type(exc).__name__}: {exc}"
            self.store.update_session(session)
            await _emit({"type": "session_error", "session_id": session_id, "error": session.error_message})
            return session
        finally:
            stop_forward.set()
            if forwarder_task:
                await forwarder_task
            self.orchestrator.unsubscribe(session_id, queue)

    def _collect_deliverables(self, session: SessionRecord, shared_board: SharedBoard) -> list[str]:
        sdir = self.store.session_dir(session.id)
        deliv_dir = sdir / "deliverables"
        deliv_dir.mkdir(parents=True, exist_ok=True)
        collected: list[str] = []

        # Copy shared artifacts & notes
        for src in sorted(shared_board.artifacts_dir.iterdir()):
            if src.is_file():
                shutil.copy2(src, deliv_dir / src.name)
                collected.append(src.name)
        for src in sorted(shared_board.notes_dir.iterdir()):
            if src.is_file():
                dest_name = f"notes/{src.name}"
                (deliv_dir / "notes").mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, deliv_dir / dest_name)
                collected.append(dest_name)

        # Write full Markdown report & final summary
        report_md = render_session_markdown(
            session,
            self.store.list_messages(session.id),
            self.store.list_verifications(session.id),
            shared_board.list_entries(),
        )
        (deliv_dir / "discussion_report.md").write_text(report_md, encoding="utf-8")
        collected.append("discussion_report.md")
        if session.final_summary:
            (deliv_dir / "final_summary.md").write_text(session.final_summary, encoding="utf-8")
            collected.append("final_summary.md")

        # Mirror to explicit --output-dir if configured
        if session.output_dir:
            out_path = Path(session.output_dir)
            out_path.mkdir(parents=True, exist_ok=True)
            for rel in collected:
                src_f = deliv_dir / rel
                dst_f = out_path / rel
                dst_f.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_f, dst_f)

        # Optional verified write-back to --workdir
        if session.apply_verified and session.workdir:
            mount = ProjectMount(Path(session.workdir))
            # Only apply actual artifacts (not internal discussion logs) into target repo
            artifacts_stage = sdir / "_verified_apply_stage"
            if artifacts_stage.exists():
                shutil.rmtree(artifacts_stage, ignore_errors=True)
            artifacts_stage.mkdir(parents=True, exist_ok=True)
            for src in sorted(shared_board.artifacts_dir.iterdir()):
                if src.is_file():
                    shutil.copy2(src, artifacts_stage / src.name)
            mount.apply_verified_deliverables(artifacts_stage)
            shutil.rmtree(artifacts_stage, ignore_errors=True)

        return collected

    def apply_session_deliverables(self, session_id: str) -> list[str]:
        """Manually apply verified shared artifacts from a completed session into its --workdir."""
        session = self.store.get_session(session_id)
        if session is None:
            raise KeyError(f"Session '{session_id}' not found.")
        if not session.workdir:
            raise ValueError("Session has no --workdir configured.")
        shared_board = SharedBoard(self.store.session_dir(session_id))
        mount = ProjectMount(Path(session.workdir))
        return mount.apply_verified_deliverables(shared_board.artifacts_dir)
