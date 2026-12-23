"""Tests for per-Agent isolated sandboxes, ACL permissions, and cross-agent reproduction."""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

import pytest

from multi_agents.models import AgentProfile
from multi_agents.sandbox import SandboxManager, SandboxPermissionError, SharedBoard


def test_sandbox_isolation_and_path_traversal_guard(tmp_path: Path):
    mgr = SandboxManager(tmp_path / "sessions", sys.executable)
    eng = AgentProfile(
        id="engineer",
        name="工程师",
        system_prompt="code",
        permission_mode="shell_exec",
    )
    ro = AgentProfile(
        id="critic",
        name="质疑官",
        system_prompt="critique",
        permission_mode="readonly",
    )

    eng_sb = mgr.get_sandbox("sess-x", eng)
    ro_sb = mgr.get_sandbox("sess-x", ro)
    assert eng_sb.root_dir != ro_sb.root_dir

    # Path escape via '..' must be blocked
    with pytest.raises(SandboxPermissionError):
        eng_sb.resolve_path("../../outside.txt")

    # Symlink escape outside sandbox must be blocked
    outside_file = tmp_path / "secret.txt"
    outside_file.write_text("secret", encoding="utf-8")
    symlink_path = eng_sb.workspace_dir / "escape_link.txt"
    symlink_path.symlink_to(outside_file)
    with pytest.raises(SandboxPermissionError):
        eng_sb.read_file("escape_link.txt")

    # Readonly agent cannot write or run shell
    with pytest.raises(SandboxPermissionError):
        ro_sb.write_file("a.txt", "blocked")
    with pytest.raises(SandboxPermissionError):
        ro_sb.run_shell_sync("echo hi")

    # Dangerous commands are blocked even for shell_exec
    with pytest.raises(SandboxPermissionError):
        eng_sb.run_shell_sync("sudo ls")


def test_cross_agent_artifact_reproduction_in_isolated_sandbox(tmp_path: Path):
    async def _run():
        mgr = SandboxManager(tmp_path / "sessions", sys.executable)
        board = SharedBoard(tmp_path / "sessions" / "sess-repro")

        engineer = AgentProfile(
            id="engineer",
            name="工程师",
            system_prompt="build",
            permission_mode="shell_exec",
        )
        verifier = AgentProfile(
            id="verifier",
            name="复核员",
            system_prompt="verify",
            permission_mode="shell_exec",
        )

        eng_sb = mgr.get_sandbox("sess-repro", engineer)
        ver_sb = mgr.get_sandbox("sess-repro", verifier)

        # Engineer writes & publishes a Python verification script
        eng_sb.write_file("calc.py", "def add(a, b):\n    return a + b\n\nif __name__ == '__main__':\n    assert add(2, 3) == 5\n    print('OK_5')\n")
        meta = board.publish_artifact(eng_sb, "calc.py", "calc.py", author="engineer")
        assert meta["name"] == "calc.py"

        # Verifier copies it into its OWN isolated sandbox and runs it
        dest = board.copy_artifact_to_sandbox("calc.py", ver_sb)
        assert dest.exists()
        assert str(dest).startswith(str(ver_sb.workspace_dir))

        res = await ver_sb.run_shell_async("python repro/calc.py")
        assert res.returncode == 0
        assert "OK_5" in res.stdout

    asyncio.run(_run())
