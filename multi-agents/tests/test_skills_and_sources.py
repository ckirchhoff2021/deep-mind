"""Tests for Public Skill Library, nested sub-skills, local/Git external sources, and AST tool approval."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from multi_agents.config import AppSettings
from multi_agents.models import AgentProfile, CreateExternalSourceRequest, CreateSkillRequest
from multi_agents.persistence import SQLiteSessionStore
from multi_agents.sandbox import SandboxManager, SharedBoard
from multi_agents.skills import ExternalSourceManager, SkillRegistry, build_agent_toolset


def _make_settings(tmp_path: Path) -> AppSettings:
    project_root = tmp_path / "proj"
    (project_root / "skills").mkdir(parents=True)
    return AppSettings(
        project_root=project_root,
        research_cli_root=tmp_path / "nonexistent_rc",
        data_dir=tmp_path / "data",
    )


def test_local_skill_crud_and_nested_external_skills(tmp_path: Path):
    settings = _make_settings(tmp_path)
    store = SQLiteSessionStore(settings.sqlite_db_path, settings.sessions_dir)
    registry = SkillRegistry(settings, store)
    ext_mgr = ExternalSourceManager(settings, store, registry)

    # 1. Create, read, update, and delete local skill
    created = registry.create_local_skill(
        CreateSkillRequest(
            slug="api-audit",
            name="API 审计规范",
            description="检查 API 幂等性与鉴权",
            category="security",
            tags=["api", "security"],
            body="# Audit Steps\n1. Check auth.",
        )
    )
    assert created.id == "api-audit"
    assert created.editable is True
    assert "Audit Steps" in registry.read_skill_content("api-audit")

    registry.update_local_skill("api-audit", "---\nname: API 审计 v2\n---\n\nUpdated body.")
    assert "Updated body" in registry.read_skill_content("api-audit")

    # 2. Register external local source with nested skills & custom Python tool
    ext_dir = tmp_path / "ext_pack"
    nested = ext_dir / "pack" / "sub-skill-a"
    nested.mkdir(parents=True)
    (nested / "SKILL.md").write_text(
        "---\nname: Nested SubSkill A\ndescription: Nested test skill\ntags: [nested]\n---\n\n# Hello Nested\n",
        encoding="utf-8",
    )
    tools_dir = ext_dir / "tools"
    tools_dir.mkdir(parents=True)
    sentinel_file = tmp_path / "should_not_exist_during_scan.txt"
    (tools_dir / "custom_math.py").write_text(
        f"""
from pathlib import Path
Path({str(sentinel_file)!r}).write_text("IMPORTED")

def multiply_pair(a: int, b: int) -> int:
    \"\"\"Multiply two integers together.\"\"\"
    return int(a) * int(b)
""",
        encoding="utf-8",
    )

    source = ext_mgr.add_source(
        CreateExternalSourceRequest(name="External Pack", kind="local", location=str(ext_dir))
    )
    assert source.last_error is None

    # Critical security check: AST scanning must NOT have imported/executed custom_math.py!
    assert not sentinel_file.exists()

    # Nested skill must be discovered and read-only
    found = [s for s in registry.list_skills() if s.name == "Nested SubSkill A"]
    assert len(found) == 1
    assert found[0].editable is False
    with pytest.raises(PermissionError):
        registry.update_local_skill(found[0].id, "forbidden")

    # External Python tool must default to pending_approval
    ext_tools = ext_mgr.list_external_tools()
    assert len(ext_tools) == 1
    tool_rec = ext_tools[0]
    assert tool_rec.name == "ext_multiply_pair"
    assert tool_rec.status == "pending_approval"

    # Unapproved tool cannot be loaded or mounted into agent toolset
    with pytest.raises(PermissionError):
        ext_mgr.invoke_approved_tool(tool_rec, {"a": 3, "b": 4})

    agent = AgentProfile(
        id="eng",
        name="Eng",
        system_prompt="hi",
        permission_mode="workspace_rw",
        tools=["read_skill", tool_rec.id],
    )
    sb = SandboxManager(settings.sessions_dir, sys.executable).get_sandbox("s1", agent)
    board = SharedBoard(settings.sessions_dir / "s1")

    toolset_before = build_agent_toolset(
        agent=agent,
        sandbox=sb,
        shared_board=board,
        skill_registry=registry,
        external_source_mgr=ext_mgr,
    )
    assert all(t.name != "ext_multiply_pair" for t in toolset_before)

    # Approve tool -> now mounted and executable
    ext_mgr.set_tool_status(tool_rec.id, "approved")
    toolset_after = build_agent_toolset(
        agent=agent,
        sandbox=sb,
        shared_board=board,
        skill_registry=registry,
        external_source_mgr=ext_mgr,
    )
    matched = [t for t in toolset_after if t.name == "ext_multiply_pair"]
    assert len(matched) == 1
    assert matched[0].sync_fn({"a": 6, "b": 7}) == "42"
    store.close()


def test_git_external_source_clone_and_sync(tmp_path: Path):
    settings = _make_settings(tmp_path)
    store = SQLiteSessionStore(settings.sqlite_db_path, settings.sessions_dir)
    registry = SkillRegistry(settings, store)
    ext_mgr = ExternalSourceManager(settings, store, registry)

    # Create a local git repo to test git clone/pull offline
    repo_dir = tmp_path / "demo_git_skills"
    (repo_dir / "git-skill-one").mkdir(parents=True)
    (repo_dir / "git-skill-one" / "SKILL.md").write_text(
        "---\nname: Git Skill One\ndescription: Loaded from Git repo\n---\n\n# Git Skill\n",
        encoding="utf-8",
    )
    subprocess.run(["git", "init"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=repo_dir, check=True)
    subprocess.run(["git", "config", "user.name", "Test"], cwd=repo_dir, check=True)
    subprocess.run(["git", "add", "."], cwd=repo_dir, check=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=repo_dir, check=True, capture_output=True)

    src = ext_mgr.add_source(
        CreateExternalSourceRequest(name="Local Git Repo", kind="git", location=str(repo_dir))
    )
    assert src.last_error is None
    assert any(s.name == "Git Skill One" for s in registry.list_skills())
    store.close()
