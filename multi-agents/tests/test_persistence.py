"""Tests for SQLite and pure JSON SessionStore backends and snapshot export."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from multi_agents.models import (
    AgentProfile,
    ConclusionActionItem,
    ConclusionArtifact,
    ConclusionEvidence,
    DiscussionConclusion,
    ExternalSource,
    ExternalToolRecord,
    SessionMessage,
    SessionRecord,
    ToolTrace,
    VerificationRecord,
)
from multi_agents.persistence import JSONSessionStore, SQLiteSessionStore


@pytest.fixture(params=["sqlite", "json"])
def store(request, tmp_path: Path):
    if request.param == "sqlite":
        s = SQLiteSessionStore(tmp_path / "test.db", tmp_path / "sessions")
        yield s
        s.close()
    else:
        yield JSONSessionStore(tmp_path / "json_data")


def test_agent_and_source_crud(store):
    agent = AgentProfile(
        id="tester",
        name="测试官",
        stance="verifier",
        system_prompt="Verify everything.",
        permission_mode="readonly",
    )
    store.upsert_agent(agent)
    fetched = store.get_agent("tester")
    assert fetched is not None
    assert fetched.name == "测试官"
    assert len(store.list_agents()) == 1

    src = ExternalSource(id="src_demo", name="Demo Src", kind="local", location="/tmp")
    store.upsert_source(src)
    assert store.get_source("src_demo") is not None

    ext_tool = ExternalToolRecord(
        id="ext:src_demo:mod:fn",
        name="ext_fn",
        source_id="src_demo",
        source_name="Demo Src",
        file_path="/tmp/mod.py",
        function_name="fn",
    )
    store.upsert_external_tool(ext_tool)
    assert store.get_external_tool(ext_tool.id).status == "pending_approval"
    updated = store.update_external_tool_status(ext_tool.id, "approved")
    assert updated is not None and updated.status == "approved"

    assert store.delete_source("src_demo") is True
    assert store.get_external_tool(ext_tool.id) is None
    assert store.delete_agent("tester") is True
    assert store.get_agent("tester") is None


def test_session_messages_verifications_and_snapshots(store):
    session = SessionRecord(
        id="sess-001",
        title="架构评审",
        goal="评估方案可行性",
        mode="propose_verify",
        default_runtime="native_openai",
        agent_ids=["architect", "verifier"],
    )
    store.create_session(session)

    trace = ToolTrace(
        session_id=session.id,
        agent_id="architect",
        runtime="native_openai",
        tool_name="workspace_write",
        arguments={"rel_path": "plan.md"},
        output="Wrote file",
        success=True,
        duration_ms=12,
    )
    msg = SessionMessage(
        session_id=session.id,
        round_num=1,
        phase="proposal",
        sender_id="architect",
        sender_name="架构师",
        runtime_used="native_openai",
        content="这是初版方案。",
        tool_traces=[trace],
    )
    store.add_message(msg)

    ver = VerificationRecord(
        session_id=session.id,
        round_num=2,
        verifier_id="verifier",
        verifier_name="复核员",
        target_agent="architect",
        verdict="PASS",
        confidence=0.92,
        summary="实证检查通过",
        evidence=["pytest 3 passed"],
        issues=[],
    )
    store.add_verification(ver)

    assert len(store.list_messages(session.id)) == 1
    assert len(store.list_tool_traces(session.id)) == 1
    assert len(store.list_verifications(session.id)) == 1

    # Check auto-exported JSON and Markdown snapshots
    sdir = store.session_dir(session.id)
    json_snap = sdir / "session.json"
    md_snap = sdir / "discussion_report.md"
    assert json_snap.exists()
    assert md_snap.exists()
    snap_data = json.loads(json_snap.read_text(encoding="utf-8"))
    assert snap_data["session"]["id"] == session.id
    assert len(snap_data["verifications"]) == 1
    assert "实证检查通过" in md_snap.read_text(encoding="utf-8")

    assert store.delete_session(session.id) is True
    assert store.get_session(session.id) is None
    assert not sdir.exists()


def test_structured_conclusion_round_trip_and_markdown(store):
    session = SessionRecord(
        id="sess-conclusion",
        title="结构化结论",
        goal="验证结论卡与同构报告",
        conclusion=DiscussionConclusion(
            overview="可以采用分阶段交付。",
            consensus=["先验证核心链路"],
            disagreements=["缓存策略仍需压测"],
            action_items=[
                ConclusionActionItem(
                    title="补充压测",
                    owner_agent_id="engineer",
                    owner_name="工程师",
                    basis="当前只有功能验证",
                    status="pending",
                )
            ],
            evidence=[ConclusionEvidence(text="核心用例通过", source="复核员 · PASS")],
            artifacts=[ConclusionArtifact(kind="artifact", name="plan.md", author="architect")],
        ),
        final_summary="完整总结正文",
    )
    store.create_session(session)

    fetched = store.get_session(session.id)
    assert fetched is not None and fetched.conclusion is not None
    assert fetched.conclusion.action_items[0].owner_agent_id == "engineer"
    report = (store.session_dir(session.id) / "discussion_report.md").read_text(encoding="utf-8")
    for expected in ("结论速览", "先验证核心链路", "缓存策略仍需压测", "补充压测", "核心用例通过", "plan.md"):
        assert expected in report
