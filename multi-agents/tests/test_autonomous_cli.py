"""Offline tests for ProjectMount, MetaPlanner, AutonomousRunner, hybrid routing, resume & REPL."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from multi_agents.cli import handle_repl_command
from multi_agents.config import AppSettings
from multi_agents.container import AppContainer
from multi_agents.orchestrator.planner import MetaPlanner
from multi_agents.runtimes.deepagents_runtime import DeepAgentsRuntime
from multi_agents.runtimes.native_openai import NativeOpenAIRuntime
from multi_agents.sandbox import ProjectMount, SandboxPermissionError


class _FakeStream:
    def __init__(self, chunks: list[Any]) -> None:
        self._chunks = chunks

    def __aiter__(self):
        self._iter = iter(self._chunks)
        return self

    async def __anext__(self):
        try:
            return next(self._iter)
        except StopIteration:
            raise StopAsyncIteration


def _text_chunk(text: str):
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=text, tool_calls=None))]
    )


def _tool_call_chunk(call_id: str, name: str, arguments: str):
    tc = SimpleNamespace(
        index=0,
        id=call_id,
        function=SimpleNamespace(name=name, arguments=arguments),
    )
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=None, tool_calls=[tc]))]
    )


class _ScriptedAsyncOpenAIClient:
    def __init__(self, script_fn):
        self._script_fn = script_fn
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    async def _create(self, **kwargs):
        return _FakeStream(self._script_fn(kwargs))


class _OfflineChatModel(BaseChatModel):
    reply_text: str = "DeepAgents 已完成本阶段产出。"

    @property
    def _llm_type(self) -> str:
        return "offline-da"

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content=self.reply_text))])


def test_project_mount_readonly_guards_and_verified_apply(tmp_path: Path):
    repo = tmp_path / "target_repo"
    (repo / "src").mkdir(parents=True)
    (repo / "src" / "main.py").write_text("def hello():\n    return 'world'\n", encoding="utf-8")
    (repo / ".env").write_text("SECRET=123\n", encoding="utf-8")

    mount = ProjectMount(repo)
    files = mount.list_files(".")
    paths = [f["path"] for f in files]
    assert "src/main.py" in paths
    assert ".env" not in paths

    hits = mount.grep("hello")
    assert len(hits) == 1 and hits[0]["path"] == "src/main.py"

    with pytest.raises(SandboxPermissionError):
        mount.read_file(".env")
    with pytest.raises(SandboxPermissionError):
        mount.read_file("../escape.txt")

    deliv = tmp_path / "deliverables"
    deliv.mkdir()
    (deliv / "generated_tool.py").write_text("print('verified')\n", encoding="utf-8")
    applied = mount.apply_verified_deliverables(deliv)
    assert applied == ["generated_tool.py"]
    assert (repo / "generated_tool.py").read_text(encoding="utf-8") == "print('verified')\n"


def test_autonomous_end_to_end_stall_replan_pause_resume_and_repl(tmp_path: Path):
    asyncio.run(_run_autonomous_suite(tmp_path))


async def _run_autonomous_suite(tmp_path: Path):
    proj_root = Path(__file__).resolve().parents[1]
    target_workdir = tmp_path / "user_project"
    target_workdir.mkdir()
    (target_workdir / "app.py").write_text("VERSION = '1.0'\n", encoding="utf-8")
    out_dir = tmp_path / "mirrored_outputs"

    kb_dir = tmp_path / "kb"
    kb_dir.mkdir()
    (kb_dir / "principles.md").write_text("# 调度原则\n\n优先采用幂等重试和背压控制。\n", encoding="utf-8")

    settings = AppSettings(
        project_root=proj_root,
        research_cli_root=tmp_path / "no_rc",
        deep_research_root=kb_dir,
        data_dir=tmp_path / "data",
    )

    # Scripted MetaPlanner: creates 2 milestones + 1 dynamic role; on stall spawns 1 specialist!
    async def mock_planner_llm(sys_p: str, user_p: str) -> str:
        if "危机排障规划师" in sys_p:
            return json.dumps(
                {
                    "action_summary": "增派边界调试专家协助修复 M1",
                    "revised_objective": "补齐边界校验并发布最终脚本",
                    "new_role": {
                        "id": "edge_debugger",
                        "name": "边界调试专家",
                        "stance": "builder",
                        "permission_mode": "workspace_rw",
                        "system_prompt": "专门修复边界缺陷",
                        "skills": [],
                        "tools": ["workspace_write", "publish_artifact", "shared_board_write"],
                    },
                },
                ensure_ascii=False,
            )
        if "一句话描述设计一个多 Agent 角色" in sys_p:
            return json.dumps(
                {
                    "id": "perf_reviewer",
                    "name": "性能评审员",
                    "stance": "verifier",
                    "permission_mode": "readonly",
                    "system_prompt": "审查性能瓶颈",
                    "skills": ["cross-verification"],
                    "tools": ["shared_board_read", "read_skill"],
                },
                ensure_ascii=False,
            )
        return json.dumps(
            {
                "rationale": "两阶段闭环：动态角色先做设计，再由工程师落盘并验证",
                "dynamic_roles": [
                    {
                        "id": "domain_designer",
                        "name": "领域设计师",
                        "stance": "proposer",
                        "permission_mode": "workspace_rw",
                        "system_prompt": "检索知识库并输出设计方案",
                        "skills": [],
                        "tools": ["kb_search", "workspace_write", "publish_artifact", "shared_board_write"],
                    }
                ],
                "milestones": [
                    {
                        "id": "m1",
                        "title": "知识库调研与架构设计",
                        "objective": "设计调度方案并发布",
                        "acceptance_criteria": ["引用知识库原则"],
                        "assigned_agent_ids": ["domain_designer"],
                        "verifier_agent_ids": ["critic"],
                        "expected_deliverables": ["design.md"],
                    },
                    {
                        "id": "m2",
                        "title": "代码落地与复核",
                        "objective": "输出可运行脚本",
                        "acceptance_criteria": ["脚本测试通过"],
                        "assigned_agent_ids": ["engineer"],
                        "verifier_agent_ids": ["critic"],
                        "expected_deliverables": ["scheduler.py"],
                    },
                ],
            },
            ensure_ascii=False,
        )

    critic_calls = {"n": 0}
    cancel_after_m1 = asyncio.Event()

    def native_script(kwargs):
        sys_p = kwargs["messages"][0]["content"]
        msgs = kwargs["messages"]

        if "名称：主持人" in sys_p:
            return [_text_chunk("# 最终交付总报告\n\n全部里程碑已实证通过。")]

        if "名称：质疑验证官" in sys_p:
            critic_calls["n"] += 1
            # Fail first 2 times on M1 to trigger stall_threshold=2 replanning!
            if critic_calls["n"] <= 2:
                return [
                    _text_chunk(
                        '发现遗漏。\n```verification\n{"target_agent":"domain_designer","verdict":"NEEDS_REVISION","confidence":0.8,"summary":"缺少细节","evidence":["已核对"],"issues":["补充边界"]}\n```'
                    )
                ]
            # 3rd call: PASS M1!
            if critic_calls["n"] == 3:
                return [
                    _text_chunk(
                        'M1 达标。\n```verification\n{"target_agent":"domain_designer","verdict":"PASS","confidence":0.95,"summary":"M1 通过","evidence":["已核对知识库"],"issues":[]}\n```'
                    )
                ]
            return [
                _text_chunk(
                    'M2 达标。\n```verification\n{"target_agent":"engineer","verdict":"PASS","confidence":0.96,"summary":"M2 通过","evidence":["已复测"],"issues":[]}\n```'
                )
            ]

        # domain_designer writes & publishes an artifact so we also test deliverables & --apply-verified!
        if "名称：领域设计师" in sys_p and msgs[-1]["role"] != "tool":
            return [
                _tool_call_chunk(
                    "call_w_design",
                    "workspace_write",
                    '{"rel_path": "design.md", "content": "# Scheduler Design\\n"}',
                )
            ]
        if "名称：领域设计师" in sys_p and msgs[-1]["role"] == "tool" and "Wrote file" in msgs[-1]["content"]:
            return [
                _tool_call_chunk(
                    "call_pub_design",
                    "publish_artifact",
                    '{"src_rel_path": "design.md", "artifact_name": "design.md"}',
                )
            ]
        return [_text_chunk("已完成本轮方案更新并发布到共享区。")]

    container = AppContainer(
        settings=settings,
        native_runtime=NativeOpenAIRuntime(
            settings,
            client_factory=lambda cfg: _ScriptedAsyncOpenAIClient(native_script),
        ),
        deepagents_runtime=DeepAgentsRuntime(
            settings,
            chat_model_factory=lambda cfg, ag: _OfflineChatModel(),
        ),
        planner=MetaPlanner(settings, llm_caller=mock_planner_llm),
    )

    # 1. Prepare autonomous session with hybrid runtime + --workdir + --roles-file + --apply-verified
    roles_yaml = proj_root / "examples" / "autonomous_demo" / "roles.yaml"
    session = await container.autonomous_runner.prepare_session(
        goal="构建并验证异步调度器",
        runtime_strategy="hybrid",
        workdir=str(target_workdir),
        output_dir=str(out_dir),
        apply_verified=True,
        roles_file=str(roles_yaml),
        max_cycles=20,
    )
    assert session.plan is not None and len(session.plan.milestones) == 2
    dyn_ids = {r.id for r in session.dynamic_roles}
    assert "domain_designer" in dyn_ids
    assert "kb_architect" in dyn_ids  # loaded from --roles-file!

    # Check hybrid runtime routing: engineer (builder/shell_exec) -> deepagents, critic (readonly verifier) -> native_openai
    agent_map = container.orchestrator.get_session_agent_map(session)
    assert container.orchestrator.resolve_agent_runtime_name(session, agent_map["engineer"]) == "deepagents"
    assert container.orchestrator.resolve_agent_runtime_name(session, agent_map["critic"]) == "native_openai"

    # 2. First run: M1 stalls after 2 failures -> replans & spawns @edge_debugger -> M1 PASS -> pauses cleanly before M2!
    async def _pause_on_m1_complete(ev: dict[str, Any]) -> None:
        if ev.get("type") == "milestone_complete" and ev["milestone"]["id"] == "m1":
            cancel_after_m1.set()

    paused = await container.autonomous_runner.execute_session(
        session.id,
        stall_threshold=2,
        cancel_event=cancel_after_m1,
        on_event=_pause_on_m1_complete,
    )
    assert paused.status == "paused"
    assert paused.plan is not None
    assert paused.plan.milestones[0].status == "completed"
    assert paused.plan.milestones[1].status in {"pending", "in_progress"}
    assert any(r.id == "edge_debugger" for r in paused.dynamic_roles)

    # 3. Resume from exact checkpoint -> completes M2 -> Final synthesis -> deliverables + --apply-verified!
    completed = await container.autonomous_runner.execute_session(session.id)
    assert completed.status == "completed"
    assert completed.consensus_reached is True
    assert all(m.status == "completed" for m in completed.plan.milestones)
    assert "design.md" in completed.deliverables
    assert (out_dir / "design.md").exists()
    assert (target_workdir / "design.md").exists()  # verified artifact applied to --workdir!

    # 4. REPL slash commands (/kb, /catalog, /add-role, /save-role)
    _, _, kb_out = await handle_repl_command(
        "/kb 幂等重试",
        container=container,
        active_session_id=completed.id,
        runtime_strategy="hybrid",
        workdir=str(target_workdir),
        roles_file=None,
        output_dir=None,
        max_cycles=10,
        max_minutes=10,
        auto_execute=False,
    )
    assert "principles.md" in kb_out

    _, _, add_out = await handle_repl_command(
        "/add-role 性能评审专家",
        container=container,
        active_session_id=completed.id,
        runtime_strategy="hybrid",
        workdir=str(target_workdir),
        roles_file=None,
        output_dir=None,
        max_cycles=10,
        max_minutes=10,
        auto_execute=False,
    )
    assert "perf_reviewer" in add_out

    _, _, save_out = await handle_repl_command(
        "/save-role perf_reviewer",
        container=container,
        active_session_id=completed.id,
        runtime_strategy="hybrid",
        workdir=str(target_workdir),
        roles_file=None,
        output_dir=None,
        max_cycles=10,
        max_minutes=10,
        auto_execute=False,
    )
    assert "永久保存" in save_out
    assert container.store.get_agent("perf_reviewer") is not None
