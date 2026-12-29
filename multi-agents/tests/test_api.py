"""End-to-end FastAPI TestClient suite covering Web UI, Agents, Skills, Sources, and Sessions."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from multi_agents.api import create_app
from multi_agents.config import AppSettings
from multi_agents.container import AppContainer
from multi_agents.orchestrator.planner import MetaPlanner
from multi_agents.runtimes.native_openai import NativeOpenAIRuntime


class _FakeStream:
    def __init__(self, text: str) -> None:
        self._done = False
        self._text = text

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self._done:
            raise StopAsyncIteration
        self._done = True
        return SimpleNamespace(
            choices=[SimpleNamespace(delta=SimpleNamespace(content=self._text, tool_calls=None))]
        )


def _mock_native_runtime(settings: AppSettings) -> NativeOpenAIRuntime:
    def _factory(_cfg):
        async def _create(**kwargs):
            return _FakeStream(
                '已评估完成。\n```verification\n{"target_agent":"architect","verdict":"PASS","confidence":0.9,"summary":"OK","evidence":["checked"],"issues":[]}\n```'
            )

        return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=_create)))

    return NativeOpenAIRuntime(settings, client_factory=_factory)


def test_full_api_lifecycle(tmp_path: Path):
    proj = Path(__file__).resolve().parents[1]
    settings = AppSettings(
        project_root=proj,
        research_cli_root=tmp_path / "no_rc",
        deep_research_root=tmp_path / "no_dr",
        data_dir=tmp_path / "data",
    )
    container = AppContainer(settings=settings, native_runtime=_mock_native_runtime(settings))
    app = create_app(container)
    client = TestClient(app)

    # 1. Health, System Info, and Web Workbench HTML
    r_index = client.get("/")
    assert r_index.status_code == 200
    assert "Multi-Agent Workbench" in r_index.text

    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json()["storage_backend"] == "sqlite"

    r_info = client.get("/api/system/info")
    assert r_info.status_code == 200
    assert len(r_info.json()["supported_runtimes"]) == 2
    assert "topic_discussion" in {mode["id"] for mode in r_info.json()["collaboration_modes"]}

    # 2. Agents CRUD, Clone, YAML Export & Import
    agents = client.get("/api/agents").json()
    assert len(agents) >= 6

    cloned = client.post("/api/agents/architect/clone", json={"new_id": "arch_v2"}).json()
    assert cloned["id"] == "arch_v2"

    yaml_text = client.get("/api/agents/export/yaml").text
    assert "arch_v2" in yaml_text

    imp = client.post("/api/agents/import", json={"format": "yaml", "content": yaml_text}).json()
    assert imp["imported_count"] >= 7

    assert client.delete("/api/agents/arch_v2").status_code == 200

    # 3. Public Skills & External Support Library + Tool Approval Gate
    skills = client.get("/api/skills").json()
    assert any(s["id"] == "cross-verification" for s in skills)

    ext_dir = tmp_path / "ext_lib"
    (ext_dir / "tools").mkdir(parents=True)
    (ext_dir / "tools" / "ping.py").write_text(
        'def ping_host(name: str) -> str:\n    """Return pong."""\n    return f"pong:{name}"\n',
        encoding="utf-8",
    )
    src = client.post(
        "/api/sources",
        json={"name": "PingPack", "kind": "local", "location": str(ext_dir)},
    ).json()
    assert src["last_error"] is None

    catalog = client.get("/api/tools/catalog").json()
    ext_tools = catalog["external_tools"]
    assert len(ext_tools) == 1
    assert ext_tools[0]["status"] == "pending_approval"

    approved = client.post(
        "/api/tools/external/status",
        params={"tool_id": ext_tools[0]["id"]},
        json={"status": "approved"},
    ).json()
    assert approved["status"] == "approved"

    # 4. Session Create (no auto-start), Detail, Interject, Export Markdown & JSON
    sess = client.post(
        "/api/sessions",
        json={
            "title": "API测试会话",
            "goal": "测试多Agent讨论API",
            "mode": "propose_verify",
            "default_runtime": "native_openai",
            "agent_ids": ["architect", "critic", "moderator"],
            "max_rounds": 2,
            "auto_start": False,
        },
    ).json()
    sid = sess["id"]

    interj = client.post(
        f"/api/sessions/{sid}/interject",
        json={"content": "请重点检查安全性", "resume_discussion": False},
    ).json()
    assert interj["sender_type"] == "human"

    detail = client.get(f"/api/sessions/{sid}").json()
    assert detail["session"]["id"] == sid
    assert len(detail["messages"]) == 1
    assert len(detail["sandboxes"]) == 3

    md_resp = client.get(f"/api/sessions/{sid}/export/markdown")
    assert md_resp.status_code == 200
    assert "API测试会话" in md_resp.text

    json_resp = client.get(f"/api/sessions/{sid}/export/json")
    assert json_resp.status_code == 200
    assert json_resp.json()["session"]["id"] == sid

    # 5. Unified Capabilities Catalog & External Knowledge Base endpoints
    cat_resp = client.get("/api/catalog")
    assert cat_resp.status_code == 200
    assert cat_resp.json()["summary"]["builtin_tools_count"] >= 15

    cat_yaml = client.get("/api/catalog/yaml")
    assert cat_yaml.status_code == 200
    assert "kb_search" in cat_yaml.text

    kb_dir = tmp_path / "api_kb"
    kb_dir.mkdir()
    (kb_dir / "handbook.md").write_text("# 分布式手册\n\n介绍 Raft 与共识算法。\n", encoding="utf-8")
    kb_add = client.post(
        "/api/knowledge",
        json={"name": "测试知识库", "location": str(kb_dir), "description": "API test KB"},
    )
    assert kb_add.status_code == 200
    kb_id = kb_add.json()["id"]
    kb_hits = client.get("/api/knowledge/search", params={"q": "Raft"}).json()
    assert len(kb_hits) == 1 and kb_hits[0]["kb_id"] == kb_id

    # 6. Local MLX status API
    mlx_resp = client.get("/api/mlx/status")
    assert mlx_resp.status_code == 200
    variants = [m["variant"] for m in mlx_resp.json()["models"]]
    assert variants == ["4b", "9b"]


def test_planner_preview_confirmation_and_autonomous_dispatch(tmp_path: Path):
    proj = Path(__file__).resolve().parents[1]
    settings = AppSettings(
        project_root=proj,
        research_cli_root=tmp_path / "no_rc",
        deep_research_root=tmp_path / "no_dr",
        data_dir=tmp_path / "data",
    )

    async def planner_llm(_system_prompt: str, _user_prompt: str) -> str:
        return json.dumps(
            {
                "rationale": "先生成方案，再独立复核",
                "dynamic_roles": [
                    {
                        "id": "api_designer",
                        "name": "API 设计员",
                        "system_prompt": "负责设计 API",
                        "stance": "proposer",
                    }
                ],
                "milestones": [
                    {
                        "id": "m1",
                        "title": "方案与验证",
                        "objective": "形成并验证方案",
                        "assigned_agent_ids": ["architect"],
                        "verifier_agent_ids": ["critic"],
                    }
                ],
            },
            ensure_ascii=False,
        )

    container = AppContainer(
        settings=settings,
        native_runtime=_mock_native_runtime(settings),
        planner=MetaPlanner(settings, llm_caller=planner_llm),
    )
    client = TestClient(create_app(container))
    sessions_before = len(container.store.list_sessions())
    agents_before = len(container.store.list_agents())

    preview_resp = client.post(
        "/api/planner/preview",
        json={
            "goal": "设计可靠 API",
            "mode": "autonomous_plan",
            "agent_ids": ["architect", "critic", "moderator"],
        },
    )
    assert preview_resp.status_code == 200
    preview = preview_resp.json()
    assert preview["plan"]["milestones"][0]["title"] == "方案与验证"
    assert preview["plan"]["topics"][0]["title"] == "方案与验证"
    assert preview["plan"]["topics"][0]["participant_agent_ids"] == ["architect", "critic"]
    assert len(container.store.list_sessions()) == sessions_before
    assert len(container.store.list_agents()) == agents_before
    assert container.store.get_agent("api_designer") is None

    preview["plan"]["milestones"][0]["title"] = "人工确认后的里程碑"
    preview["dynamic_roles"][0]["name"] = "人工修改角色"
    create_resp = client.post(
        "/api/sessions",
        json={
            "title": "自治 Web 调度测试",
            "goal": "设计可靠 API",
            "mode": "autonomous_plan",
            "agent_ids": ["architect", "critic", "moderator"],
            "max_rounds": 4,
            "plan": preview["plan"],
            "dynamic_roles": preview["dynamic_roles"],
            "save_dynamic_roles": True,
            "auto_start": False,
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    created = create_resp.json()
    assert created["plan"]["milestones"][0]["title"] == "人工确认后的里程碑"
    assert container.store.get_agent("api_designer").name == "人工修改角色"

    final = asyncio.run(container.orchestrator.run_session(created["id"]))
    assert final.status == "completed"
    assert final.plan.milestones[0].status == "completed"
    assert final.conclusion is not None


def test_topic_preview_and_segmented_discussion_with_round_guardrail(tmp_path: Path):
    proj = Path(__file__).resolve().parents[1]
    settings = AppSettings(
        project_root=proj,
        research_cli_root=tmp_path / "no_rc",
        deep_research_root=tmp_path / "no_dr",
        data_dir=tmp_path / "data",
    )

    async def planner_llm(_system_prompt: str, _user_prompt: str) -> str:
        return json.dumps(
            {
                "rationale": "按可靠性和风险分话题讨论",
                "topics": [
                    {
                        "id": "reliability",
                        "title": "可靠性设计",
                        "focus": "讨论幂等、重试与故障恢复",
                        "participant_agent_ids": ["architect", "ghost", "critic"],
                    },
                    {
                        "id": "risks",
                        "title": "上线风险",
                        "focus": "讨论监控、回滚与剩余风险",
                        "participant_agent_ids": ["critic"],
                    },
                    {
                        "id": "ignored",
                        "title": "超出上限的话题",
                        "focus": "不应出现在预览中",
                    },
                ],
            },
            ensure_ascii=False,
        )

    container = AppContainer(
        settings=settings,
        native_runtime=_mock_native_runtime(settings),
        planner=MetaPlanner(settings, llm_caller=planner_llm),
    )
    client = TestClient(create_app(container))
    preview_resp = client.post(
        "/api/planner/preview",
        json={
            "goal": "设计可靠的任务队列",
            "mode": "topic_discussion",
            "agent_ids": ["architect", "critic", "moderator"],
            "max_topics": 2,
        },
    )
    assert preview_resp.status_code == 200, preview_resp.text
    preview = preview_resp.json()
    assert len(preview["plan"]["topics"]) == 2
    assert preview["plan"]["topics"][0]["participant_agent_ids"] == ["architect", "critic"]
    assert preview["plan"]["milestones"] == []

    create_resp = client.post(
        "/api/sessions",
        json={
            "title": "分话题讨论测试",
            "goal": "设计可靠的任务队列",
            "mode": "topic_discussion",
            "agent_ids": ["architect", "critic", "moderator"],
            "max_rounds": 1,
            "plan": preview["plan"],
            "dynamic_roles": [],
            "auto_start": False,
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    session_id = create_resp.json()["id"]
    queue = container.orchestrator.subscribe(session_id)
    final = asyncio.run(container.orchestrator.run_session(session_id))
    events = []
    while not queue.empty():
        events.append(queue.get_nowait())
    container.orchestrator.unsubscribe(session_id, queue)

    assert final.status == "completed"
    assert final.current_round == 1
    assert final.plan.topics[0].status == "completed"
    assert final.plan.topics[0].summary
    assert final.plan.topics[1].status == "pending"
    assert final.consensus_reached is False
    assert final.conclusion is not None
    assert any("上线风险" in item.title for item in final.conclusion.action_items)

    messages = container.store.list_messages(session_id)
    topic_messages = [msg for msg in messages if msg.phase != "synthesis"]
    assert len(topic_messages) == 7
    assert {msg.phase for msg in topic_messages} == {"opening", "critique", "revision", "convergence"}
    assert all(msg.metadata["topic_id"] == "reliability" for msg in topic_messages)
    assert sum(msg.phase == "opening" for msg in topic_messages) == 2
    assert sum(msg.phase == "critique" for msg in topic_messages) == 2
    assert sum(msg.phase == "revision" for msg in topic_messages) == 2
    assert messages[-1].phase == "synthesis"
    assert "topic_id" not in messages[-1].metadata

    topic_turns = [ev for ev in events if ev["type"] == "turn_start" and ev["phase"] != "synthesis"]
    topic_tokens = [ev for ev in events if ev["type"] == "token_delta" and ev["phase"] != "synthesis"]
    topic_message_events = [
        ev for ev in events if ev["type"] == "message" and ev["message"]["phase"] != "synthesis"
    ]
    assert topic_turns and all(ev["topic_id"] == "reliability" for ev in topic_turns)
    assert topic_tokens and all(ev["topic_id"] == "reliability" for ev in topic_tokens)
    assert topic_message_events and all(ev["topic_id"] == "reliability" for ev in topic_message_events)
    assert [ev["type"] for ev in events if ev["type"].startswith("topic_")] == [
        "topic_start", "topic_complete"
    ]
