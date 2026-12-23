"""One-click Local Apple Silicon MLX (Qwen3.5 4B / 9B) server lifecycle manager reusing research-cli."""

from __future__ import annotations

import os
import signal
import socket
import subprocess
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import httpx

from multi_agents.config import AppSettings

MLXVariant = Literal["4b", "9b"]
MLXBackend = Literal["optiq", "mlx-lm"]


@dataclass(frozen=True)
class MLXModelSpec:
    variant: MLXVariant
    display_name: str
    checkpoint_rel: str
    default_port: int
    disk_size: str
    peak_memory: str
    speed_hint: str
    recommended_for: str


MLX_SPECS: dict[MLXVariant, MLXModelSpec] = {
    "4b": MLXModelSpec(
        variant="4b",
        display_name="Qwen3.5-4B-OptiQ-4bit",
        checkpoint_rel="checkpoints/Qwen3.5-4B-OptiQ-4bit",
        default_port=8103,
        disk_size="3.77 GB",
        peak_memory="~3.5 GB",
        speed_hint="~45 tok/s",
        recommended_for="极速响应、质疑审校、轻量摘要与低内存常驻",
    ),
    "9b": MLXModelSpec(
        variant="9b",
        display_name="Qwen3.5-9B-OptiQ-4bit",
        checkpoint_rel="checkpoints/Qwen3.5-9B-OptiQ-4bit",
        default_port=8105,
        disk_size="7.65 GB",
        peak_memory="~7.3 GB",
        speed_hint="~26 tok/s",
        recommended_for="复杂推理、架构设计、代码编写与高质量中文问答",
    ),
}


@dataclass
class _ManagedProcess:
    variant: MLXVariant
    backend: MLXBackend
    port: int
    process: subprocess.Popen[Any]
    log_path: Path
    started_at: float
    thinking: bool
    mtp: bool


class LocalMLXManager:
    """Manages launching, probing, and stopping local Qwen3.5 4B & 9B MLX servers."""

    def __init__(self, settings: AppSettings) -> None:
        self.settings = settings
        self._lock = threading.RLock()
        self._procs: dict[MLXVariant, _ManagedProcess] = {}

    def _checkpoint_dir(self, variant: MLXVariant) -> Path:
        return self.settings.research_cli_root / MLX_SPECS[variant].checkpoint_rel

    def _python_bin(self) -> Path:
        return self.settings.research_cli_root / ".venv" / "bin" / "python"

    def _probe_models_endpoint(self, port: int) -> tuple[bool, list[str]]:
        # Ultra-fast local TCP pre-check (<1ms on ECONNREFUSED) before HTTP request
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.08):
                pass
        except OSError:
            return False, []

        url = f"http://127.0.0.1:{port}/v1/models"
        try:
            with httpx.Client(trust_env=False, timeout=0.6) as client:
                resp = client.get(url, headers={"Authorization": "Bearer sk-optiq-local"})
            if resp.status_code == 200:
                payload = resp.json()
                ids = [
                    str(item.get("id"))
                    for item in payload.get("data", [])
                    if isinstance(item, dict) and item.get("id")
                ]
                return True, ids
        except Exception:
            pass
        return False, []

    def get_variant_status(self, variant: MLXVariant) -> dict[str, Any]:
        spec = MLX_SPECS[variant]
        ckpt_dir = self._checkpoint_dir(variant)
        ckpt_ready = ckpt_dir.exists() and ckpt_dir.is_dir()
        py_ready = self._python_bin().exists()

        with self._lock:
            managed = self._procs.get(variant)
            port = managed.port if managed else spec.default_port
            pid: int | None = None
            proc_alive = False
            exit_code: int | None = None
            backend = managed.backend if managed else "optiq"
            log_path = managed.log_path if managed else (self.settings.data_dir / f"mlx_{variant}.log")

            if managed is not None:
                rc = managed.process.poll()
                if rc is None:
                    proc_alive = True
                    pid = managed.process.pid
                else:
                    exit_code = rc
                    self._procs.pop(variant, None)

        http_ready, live_models = self._probe_models_endpoint(port)
        if http_ready:
            state = "running"
        elif proc_alive:
            state = "starting"
        elif exit_code is not None and exit_code != 0:
            state = "failed"
        else:
            state = "stopped"

        return {
            "variant": variant,
            "display_name": spec.display_name,
            "tier_name": f"local_{variant}",
            "state": state,
            "port": port,
            "base_url": f"http://127.0.0.1:{port}/v1",
            "api_key_hint": "sk-optiq-local",
            "backend": backend,
            "pid": pid,
            "checkpoint_ready": ckpt_ready,
            "checkpoint_path": str(ckpt_dir),
            "python_ready": py_ready,
            "live_models": live_models,
            "disk_size": spec.disk_size,
            "peak_memory": spec.peak_memory,
            "speed_hint": spec.speed_hint,
            "recommended_for": spec.recommended_for,
            "log_tail": self.read_logs(variant, max_lines=12) if log_path.exists() else "",
        }

    def list_status(self) -> list[dict[str, Any]]:
        return [self.get_variant_status("4b"), self.get_variant_status("9b")]

    def start(
        self,
        variant: MLXVariant,
        *,
        backend: MLXBackend = "optiq",
        port: int | None = None,
        thinking: bool = False,
        mtp: bool = True,
    ) -> dict[str, Any]:
        spec = MLX_SPECS[variant]
        target_port = port or spec.default_port

        py_bin = self._python_bin()
        if not py_bin.exists():
            raise FileNotFoundError(
                f"research-cli Python environment not found: {py_bin}"
            )
        ckpt_dir = self._checkpoint_dir(variant)
        if not ckpt_dir.exists():
            raise FileNotFoundError(
                f"MLX checkpoint not found: {ckpt_dir}"
            )

        # Already serving on this port?
        already_up, _ = self._probe_models_endpoint(target_port)
        if already_up:
            return self.get_variant_status(variant)

        with self._lock:
            existing = self._procs.get(variant)
            if existing is not None and existing.process.poll() is None:
                return self.get_variant_status(variant)

            log_path = self.settings.data_dir / f"mlx_{variant}.log"
            log_path.parent.mkdir(parents=True, exist_ok=True)
            log_file = open(log_path, "w", encoding="utf-8")

            cmd = [
                str(py_bin),
                "-m",
                "servers.qwen_server",
                "--backend",
                backend,
                "--model",
                variant,
                "--port",
                str(target_port),
            ]
            if not thinking:
                cmd.append("--no-thinking")
            if backend == "optiq" and mtp:
                cmd.append("--mtp")

            proc = subprocess.Popen(
                cmd,
                cwd=str(self.settings.research_cli_root),
                stdout=log_file,
                stderr=subprocess.STDOUT,
                env=dict(os.environ),
                start_new_session=True,
            )
            self._procs[variant] = _ManagedProcess(
                variant=variant,
                backend=backend,
                port=target_port,
                process=proc,
                log_path=log_path,
                started_at=time.time(),
                thinking=thinking,
                mtp=mtp,
            )

        return self.get_variant_status(variant)

    def stop(self, variant: MLXVariant) -> dict[str, Any]:
        with self._lock:
            managed = self._procs.pop(variant, None)
        if managed is not None and managed.process.poll() is None:
            try:
                os.killpg(os.getpgid(managed.process.pid), signal.SIGTERM)
            except Exception:
                managed.process.terminate()
            try:
                managed.process.wait(timeout=6.0)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(os.getpgid(managed.process.pid), signal.SIGKILL)
                except Exception:
                    managed.process.kill()
        return self.get_variant_status(variant)

    def read_logs(self, variant: MLXVariant, max_lines: int = 60) -> str:
        log_path = self.settings.data_dir / f"mlx_{variant}.log"
        if not log_path.exists():
            return ""
        lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(lines[-max_lines:])
