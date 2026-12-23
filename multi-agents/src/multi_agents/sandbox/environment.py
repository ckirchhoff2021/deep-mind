"""Per-Agent isolated workspace, path traversal guard, permission ACL, and subprocess runner."""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from multi_agents.models import AgentProfile, PermissionMode

DANGEROUS_COMMAND_PATTERNS = [
    re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+/\s*$"),
    re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+/(?:\s|$)"),
    re.compile(r"\bsudo\b"),
    re.compile(r"\bshutdown\b|\breboot\b|\bhalt\b"),
    re.compile(r"\bmkfs\b|\bdd\s+if="),
    re.compile(r":\(\)\s*\{\s*:\|:\s*&\s*\};:"),
]


class SandboxPermissionError(PermissionError):
    """Raised when an agent attempts an operation disallowed by its sandbox policy."""


@dataclass
class ShellExecutionResult:
    command: str
    returncode: int
    stdout: str
    stderr: str
    timed_out: bool = False


class AgentSandbox:
    """Isolated per-agent workspace with strict path boundary and role-based ACL."""

    def __init__(
        self,
        *,
        session_id: str,
        agent_id: str,
        root_dir: Path,
        permission_mode: PermissionMode,
        python_executable: str,
        shell_timeout: int = 45,
    ) -> None:
        self.session_id = session_id
        self.agent_id = agent_id
        self.root_dir = Path(root_dir).resolve()
        self.workspace_dir = self.root_dir / "workspace"
        self.scratch_dir = self.root_dir / "scratch"
        self.memory_dir = self.root_dir / "memory"
        self.permission_mode = permission_mode
        self.python_executable = python_executable
        self.shell_timeout = shell_timeout

        for directory in (self.workspace_dir, self.scratch_dir, self.memory_dir):
            directory.mkdir(parents=True, exist_ok=True)

    def resolve_path(self, rel_path: str = ".", *, area: str = "workspace") -> Path:
        """Resolve a path inside the agent's sandbox, blocking traversal and symlink escapes."""
        base = {
            "workspace": self.workspace_dir,
            "scratch": self.scratch_dir,
            "memory": self.memory_dir,
            "root": self.root_dir,
        }.get(area, self.workspace_dir).resolve()

        candidate_raw = (rel_path or ".").strip()
        if Path(candidate_raw).is_absolute():
            candidate = Path(candidate_raw).resolve()
        else:
            candidate = (base / candidate_raw).resolve()

        try:
            candidate.relative_to(self.root_dir)
        except ValueError as exc:
            raise SandboxPermissionError(
                f"Path escape blocked for agent '{self.agent_id}': '{rel_path}' resolves outside sandbox"
            ) from exc
        return candidate

    def list_files(self, rel_path: str = ".") -> list[dict[str, Any]]:
        target = self.resolve_path(rel_path)
        if not target.exists():
            return []
        if target.is_file():
            return [
                {
                    "path": str(target.relative_to(self.workspace_dir)),
                    "size": target.stat().st_size,
                    "type": "file",
                }
            ]
        items: list[dict[str, Any]] = []
        for path in sorted(target.rglob("*")):
            if any(part.startswith(".") or part == "__pycache__" for part in path.parts):
                continue
            try:
                rel = str(path.relative_to(self.workspace_dir))
            except ValueError:
                rel = str(path.relative_to(self.root_dir))
            items.append(
                {
                    "path": rel,
                    "size": path.stat().st_size if path.is_file() else 0,
                    "type": "dir" if path.is_dir() else "file",
                }
            )
        return items[:200]

    def read_file(self, rel_path: str, max_chars: int = 16000) -> str:
        target = self.resolve_path(rel_path)
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"File not found in workspace: {rel_path}")
        content = target.read_text(encoding="utf-8", errors="replace")
        if len(content) > max_chars:
            return content[:max_chars] + f"\n\n... [truncated {len(content) - max_chars} chars]"
        return content

    def write_file(self, rel_path: str, content: str) -> Path:
        if self.permission_mode == "readonly":
            raise SandboxPermissionError(
                f"Agent '{self.agent_id}' is in readonly mode and cannot write files."
            )
        target = self.resolve_path(rel_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return target

    def delete_file(self, rel_path: str) -> bool:
        if self.permission_mode == "readonly":
            raise SandboxPermissionError(
                f"Agent '{self.agent_id}' is in readonly mode and cannot delete files."
            )
        target = self.resolve_path(rel_path)
        if target.exists() and target.is_file():
            target.unlink()
            return True
        return False

    def _build_subprocess_env(self) -> dict[str, str]:
        env = dict(os.environ)
        py_bin_dir = str(Path(self.python_executable).resolve().parent)
        env["PATH"] = f"{py_bin_dir}:{env.get('PATH', '')}"
        env["MAS_AGENT_ID"] = self.agent_id
        env["MAS_SESSION_ID"] = self.session_id
        env["MAS_WORKSPACE_DIR"] = str(self.workspace_dir)
        env["MAS_PYTHON_BIN"] = self.python_executable
        return env

    def _validate_command(self, command: str) -> None:
        if self.permission_mode != "shell_exec":
            raise SandboxPermissionError(
                f"Agent '{self.agent_id}' has permission '{self.permission_mode}' and cannot execute shell commands."
            )
        for pattern in DANGEROUS_COMMAND_PATTERNS:
            if pattern.search(command):
                raise SandboxPermissionError(f"Blocked dangerous shell command: {command}")

    async def run_shell_async(
        self, command: str, *, timeout: int | None = None
    ) -> ShellExecutionResult:
        self._validate_command(command)
        effective_timeout = min(timeout or self.shell_timeout, 300)
        proc = await asyncio.create_subprocess_exec(
            "/bin/zsh",
            "-lc",
            command,
            cwd=str(self.workspace_dir),
            env=self._build_subprocess_env(),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=effective_timeout)
            return ShellExecutionResult(
                command=command,
                returncode=proc.returncode or 0,
                stdout=stdout_b.decode("utf-8", errors="replace")[:12000],
                stderr=stderr_b.decode("utf-8", errors="replace")[:6000],
                timed_out=False,
            )
        except asyncio.TimeoutError:
            proc.kill()
            await proc.communicate()
            return ShellExecutionResult(
                command=command,
                returncode=-1,
                stdout="",
                stderr=f"Command timed out after {effective_timeout}s",
                timed_out=True,
            )

    def run_shell_sync(self, command: str, *, timeout: int | None = None) -> ShellExecutionResult:
        self._validate_command(command)
        effective_timeout = min(timeout or self.shell_timeout, 300)
        try:
            completed = subprocess.run(
                ["/bin/zsh", "-lc", command],
                cwd=str(self.workspace_dir),
                env=self._build_subprocess_env(),
                capture_output=True,
                text=True,
                timeout=effective_timeout,
            )
            return ShellExecutionResult(
                command=command,
                returncode=completed.returncode,
                stdout=completed.stdout[:12000],
                stderr=completed.stderr[:6000],
                timed_out=False,
            )
        except subprocess.TimeoutExpired:
            return ShellExecutionResult(
                command=command,
                returncode=-1,
                stdout="",
                stderr=f"Command timed out after {effective_timeout}s",
                timed_out=True,
            )

    def summary(self) -> dict[str, Any]:
        files = self.list_files(".")
        return {
            "agent_id": self.agent_id,
            "root_dir": str(self.root_dir),
            "workspace_dir": str(self.workspace_dir),
            "permission_mode": self.permission_mode,
            "python_executable": self.python_executable,
            "file_count": sum(1 for f in files if f["type"] == "file"),
            "files": files[:30],
        }


class SandboxManager:
    """Manages isolated AgentSandbox instances scoped per session."""

    def __init__(self, sessions_dir: Path, default_python: str) -> None:
        self.sessions_dir = Path(sessions_dir)
        self.default_python = default_python

    def get_sandbox(self, session_id: str, agent: AgentProfile) -> AgentSandbox:
        safe_agent_id = re.sub(r"[^a-zA-Z0-9_\-]", "_", agent.id)
        root_dir = self.sessions_dir / session_id / "agents" / safe_agent_id
        python_exec = agent.python_executable or self.default_python
        return AgentSandbox(
            session_id=session_id,
            agent_id=agent.id,
            root_dir=root_dir,
            permission_mode=agent.permission_mode,
            python_executable=python_exec,
            shell_timeout=agent.shell_timeout,
        )

    def inspect_session_sandboxes(
        self, session_id: str, agents: list[AgentProfile]
    ) -> list[dict[str, Any]]:
        result: list[dict[str, Any]] = []
        for agent in agents:
            sandbox = self.get_sandbox(session_id, agent)
            result.append(sandbox.summary())
        return result
