"""End-to-end FastAPI TestClient suite covering Web UI, Agents, Skills, Sources, and Sessions."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient

from multi_agents.api import create_app
from multi_agents.config import AppSettings
from multi_agents.container import AppContainer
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
