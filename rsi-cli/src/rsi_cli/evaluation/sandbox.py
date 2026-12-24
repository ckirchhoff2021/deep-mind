"""Isolated subprocess sandbox for evaluating untrusted candidate code."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from rsi_cli.config import SafetyConfig
from rsi_cli.core.exceptions import SandboxTimeoutError

_SANDBOX_RUNNER_SCRIPT = r'''
import importlib.util
import json
import sys
import time
import traceback

def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

def main():
    candidate_path = sys.argv[1]
    benchmark_path = sys.argv[2]
    entry_fn_name = sys.argv[3]

    try:
        cand_mod = load_module("rsi_candidate", candidate_path)
    except Exception as exc:
        print(json.dumps({"fatal_error": f"Candidate import failed: {exc}\n{traceback.format_exc()}"}))
        return

    entry_fn = getattr(cand_mod, entry_fn_name, None)
    if not callable(entry_fn):
        print(json.dumps({"fatal_error": f"Entry function '{entry_fn_name}' not found or not callable"}))
        return

    try:
        bench_mod = load_module("rsi_benchmark", benchmark_path)
        cases = bench_mod.get_benchmark_cases()
        scorer = bench_mod.score_output
    except Exception as exc:
        print(json.dumps({"fatal_error": f"Benchmark load failed: {exc}\n{traceback.format_exc()}"}))
        return

    results = []
    for case in cases:
        t0 = time.perf_counter()
        try:
            output = entry_fn(case["input"])
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            scored = scorer(case["input"], output, case.get("expected"), case.get("metadata", {}))
            results.append({
                "case_id": str(case["id"]),
                "split": str(case.get("split", "train")),
                "passed": bool(scored.get("passed", False)),
                "score": float(scored.get("score", 0.0)),
                "latency_ms": round(elapsed_ms, 3),
                "error": str(scored.get("error", "")),
                "details": scored.get("details", {}),
            })
        except Exception as exc:
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            results.append({
                "case_id": str(case["id"]),
                "split": str(case.get("split", "train")),
                "passed": False,
                "score": 0.0,
                "latency_ms": round(elapsed_ms, 3),
                "error": f"{type(exc).__name__}: {exc}",
                "details": {},
            })

    print(json.dumps({"cases": results}))

if __name__ == "__main__":
    main()
'''


class SubprocessSandbox:
    """Executes candidate code against a benchmark in an isolated temporary subprocess."""

    def __init__(self, safety_config: SafetyConfig) -> None:
        self.safety_config = safety_config

    def run(
        self,
        candidate_code: str,
        benchmark_path: Path,
        entry_function: str = "solve",
    ) -> dict[str, Any]:
        with tempfile.TemporaryDirectory(prefix="rsi_sandbox_") as tmpdir:
            tmp = Path(tmpdir)
            cand_file = tmp / "candidate.py"
            runner_file = tmp / "runner.py"
            cand_file.write_text(candidate_code, encoding="utf-8")
            runner_file.write_text(_SANDBOX_RUNNER_SCRIPT, encoding="utf-8")

            env = {
                "PATH": os.environ.get("PATH", ""),
                "PYTHONDONTWRITEBYTECODE": "1",
                "PYTHONNOUSERSITE": "1",
            }

            try:
                proc = subprocess.run(
                    [
                        sys.executable,
                        "-I",
                        str(runner_file),
                        str(cand_file),
                        str(benchmark_path.resolve()),
                        entry_function,
                    ],
                    cwd=tmpdir,
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=self.safety_config.sandbox_timeout_sec,
                    check=False,
                )
            except subprocess.TimeoutExpired as exc:
                raise SandboxTimeoutError(
                    f"Sandbox execution timed out after {self.safety_config.sandbox_timeout_sec}s"
                ) from exc

            stdout = proc.stdout.strip()
            if not stdout:
                stderr = proc.stderr.strip() or f"Exit code {proc.returncode}"
                return {"fatal_error": f"Sandbox produced no output: {stderr}"}

            # Parse the last JSON line in case candidate printed debug text
            last_line = stdout.splitlines()[-1]
            try:
                return json.loads(last_line)
            except json.JSONDecodeError as exc:
                return {
                    "fatal_error": f"Invalid JSON from sandbox: {exc}; stdout={stdout[-300:]}"
                }
