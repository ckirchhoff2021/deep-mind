"""Pluggable LLM providers (research-cli, Gemini, OpenAI-compatible, and offline mock)."""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from abc import ABC, abstractmethod
from dataclasses import replace
from pathlib import Path

from rsi_cli.config import LLMConfig
from rsi_cli.core.exceptions import ProviderError

try:
    from dotenv import load_dotenv
except ImportError:  # Keep the offline mock usable without optional dependencies installed.
    load_dotenv = None


class LLMProvider(ABC):
    """Abstract interface for code/hypothesis generation backends."""

    @abstractmethod
    def complete(self, system_prompt: str, user_prompt: str, temperature: float | None = None) -> str:
        """Return text completion for the given prompts."""


class GeminiProvider(LLMProvider):
    """Zero-dependency HTTP client for the Gemini Developer REST API."""

    def __init__(self, config: LLMConfig) -> None:
        self.config = config
        self.api_key = os.environ.get(config.api_key_env, "").strip()
        if not self.api_key:
            raise ProviderError(
                f"Environment variable '{config.api_key_env}' is not set for GeminiProvider."
            )

    def complete(self, system_prompt: str, user_prompt: str, temperature: float | None = None) -> str:
        base = self.config.base_url.rstrip("/") or "https://generativelanguage.googleapis.com/v1beta"
        url = f"{base}/models/{self.config.model}:generateContent?key={self.api_key}"
        payload = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {
                "temperature": self.config.temperature if temperature is None else temperature,
            },
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.config.timeout_sec) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.URLError as exc:
            raise ProviderError(f"Gemini API request failed: {exc}") from exc

        try:
            return data["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError) as exc:
            raise ProviderError(f"Unexpected Gemini API response structure: {data}") from exc


class OpenAIProvider(LLMProvider):
    """Zero-dependency HTTP client for OpenAI-compatible Chat Completions APIs (OpenAI, vLLM, Ollama)."""

    def __init__(self, config: LLMConfig) -> None:
        self.config = config
        self.api_key = os.environ.get(config.api_key_env or "OPENAI_API_KEY", "").strip()
        if not self.api_key and not config.base_url:
            raise ProviderError(
                f"Environment variable '{config.api_key_env or 'OPENAI_API_KEY'}' is not set."
            )

    def complete(self, system_prompt: str, user_prompt: str, temperature: float | None = None) -> str:
        base = self.config.base_url.rstrip("/") or "https://api.openai.com/v1"
        url = f"{base}/chat/completions"
        payload = {
            "model": self.config.model,
            "temperature": self.config.temperature if temperature is None else temperature,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        if self.config.stream:
            payload["stream"] = True
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.config.timeout_sec) as resp:
                if self.config.stream:
                    return self._read_stream(resp)
                data = json.loads(resp.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError) as exc:
            raise ProviderError(f"OpenAI-compatible API request failed: {exc}") from exc

        try:
            return data["choices"][0]["message"]["content"]
        except (KeyError, IndexError) as exc:
            raise ProviderError(f"Unexpected OpenAI API response structure: {data}") from exc

    @staticmethod
    def _read_stream(resp) -> str:
        chunks: list[str] = []
        for raw_line in resp:
            line = raw_line.decode("utf-8").strip()
            if not line.startswith("data:"):
                continue
            event = line[5:].strip()
            if event == "[DONE]":
                break
            try:
                data = json.loads(event)
            except json.JSONDecodeError as exc:
                raise ProviderError("Invalid JSON in OpenAI-compatible stream.") from exc
            choices = data.get("choices") or []
            if not choices:
                continue
            content = (choices[0].get("delta") or {}).get("content")
            if content:
                chunks.append(content)
        if not chunks:
            raise ProviderError("OpenAI-compatible stream returned no text content.")
        return "".join(chunks)


class ResearchProvider(OpenAIProvider):
    """Reuse research-cli's OPTIMIZER credentials, falling back to BRAIN."""

    def __init__(self, config: LLMConfig) -> None:
        configured_env = config.env_file or os.environ.get("RSI_ENV_FILE", "").strip()
        env_file = (
            Path(configured_env).expanduser()
            if configured_env
            else Path(__file__).resolve().parents[5] / "research-cli" / ".env"
        )
        if configured_env and not env_file.is_file():
            raise ProviderError(f"research-cli environment file not found: {env_file}")
        if env_file.is_file():
            if load_dotenv is None:
                raise ProviderError(
                    "research provider requires python-dotenv; run with research-cli/.venv/bin/python."
                )
            load_dotenv(env_file, override=False)

        profile = "BRAIN" if config.api_key_env == "BRAIN_API_KEY" else "OPTIMIZER"
        if profile == "OPTIMIZER" and not (
            os.environ.get("OPTIMIZER_API_KEY", "").strip()
            and (config.base_url or os.environ.get("OPTIMIZER_API_URL", "").strip())
            and (config.model or os.environ.get("OPTIMIZER_MODEL_NAME", "").strip())
        ):
            profile = "BRAIN"
        resolved = replace(
            config,
            api_key_env=f"{profile}_API_KEY",
            base_url=config.base_url or os.environ.get(f"{profile}_API_URL", "").strip(),
            model=config.model or os.environ.get(f"{profile}_MODEL_NAME", "").strip(),
            stream=True,
        )
        missing = [
            name
            for name, value in (
                (f"{profile}_API_KEY", os.environ.get(f"{profile}_API_KEY", "").strip()),
                (f"{profile}_API_URL", resolved.base_url),
                (f"{profile}_MODEL_NAME", resolved.model),
            )
            if not value
        ]
        if missing:
            raise ProviderError(
                f"Missing research-cli settings: {', '.join(missing)}. "
                f"Configure OPTIMIZER_* or BRAIN_* in {env_file} or pass --env-file."
            )
        super().__init__(resolved)


class MockHeuristicProvider(LLMProvider):
    """Offline deterministic/progressive provider for local demos and CI testing without API keys.

    Demonstrates realistic iterative algorithmic improvements on the built-in knapsack/scheduling
    benchmark (naive -> value-sorted -> density-greedy -> exact DP -> optimized 1D DP with pruning).
    """

    _EVOLUTION_STAGES: list[tuple[str, str]] = [
        (
            "Sort items by value descending before greedy packing",
            '''"""Stage 1: Value-descending greedy solver."""

def solve(problem: dict) -> list[str]:
    capacity = int(problem["capacity"])
    items = sorted(problem["items"], key=lambda x: x["value"], reverse=True)
    chosen = []
    used = 0
    for item in items:
        w = int(item["weight"])
        if used + w <= capacity:
            chosen.append(item["id"])
            used += w
    return chosen
''',
        ),
        (
            "Use value-to-weight density ratio with single-item fallback",
            '''"""Stage 2: Density-ratio greedy with best-single-item safeguard."""

def solve(problem: dict) -> list[str]:
    capacity = int(problem["capacity"])
    items = [it for it in problem["items"] if int(it["weight"]) <= capacity]
    if not items:
        return []

    ranked = sorted(
        items,
        key=lambda x: (x["value"] / max(1, x["weight"]), x["value"]),
        reverse=True,
    )
    greedy_ids = []
    greedy_val = 0
    used = 0
    for item in ranked:
        w = int(item["weight"])
        if used + w <= capacity:
            greedy_ids.append(item["id"])
            used += w
            greedy_val += int(item["value"])

    best_single = max(items, key=lambda x: int(x["value"]))
    if int(best_single["value"]) > greedy_val:
        return [best_single["id"]]
    return greedy_ids
''',
        ),
        (
            "Replace greedy heuristic with exact 0/1 dynamic programming",
            '''"""Stage 3: Exact 2D Dynamic Programming solver for 0/1 Knapsack."""

def solve(problem: dict) -> list[str]:
    capacity = int(problem["capacity"])
    items = [it for it in problem["items"] if 0 < int(it["weight"]) <= capacity]
    n = len(items)
    if n == 0 or capacity <= 0:
        return []

    dp = [[0] * (capacity + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        w = int(items[i - 1]["weight"])
        v = int(items[i - 1]["value"])
        prev = dp[i - 1]
        curr = dp[i]
        for c in range(capacity + 1):
            best = prev[c]
            if w <= c:
                cand = prev[c - w] + v
                if cand > best:
                    best = cand
            curr[c] = best

    chosen = []
    c = capacity
    for i in range(n, 0, -1):
        if dp[i][c] != dp[i - 1][c]:
            chosen.append(items[i - 1]["id"])
            c -= int(items[i - 1]["weight"])
    chosen.reverse()
    return chosen
''',
        ),
        (
            "Optimize exact DP with sparse state dictionary and upper-bound pruning",
            '''"""Stage 4: Sparse-state exact DP with suffix-value pruning for speed and optimality."""

def solve(problem: dict) -> list[str]:
    capacity = int(problem["capacity"])
    items = [it for it in problem["items"] if 0 < int(it["weight"]) <= capacity]
    if not items or capacity <= 0:
        return []

    # Sort heavier/higher-density items first to shrink reachable sparse weight states
    items.sort(key=lambda x: (x["value"] / x["weight"], x["weight"]), reverse=True)
    # Map reachable weight -> (best_value, bitmask)
    states: dict[int, tuple[int, int]] = {0: (0, 0)}

    for idx, item in enumerate(items):
        w = int(item["weight"])
        v = int(item["value"])
        bit = 1 << idx
        updates: list[tuple[int, int, int]] = []
        for curr_w, (curr_v, mask) in states.items():
            nw = curr_w + w
            if nw <= capacity:
                nv = curr_v + v
                existing = states.get(nw)
                if existing is None or nv > existing[0]:
                    updates.append((nw, nv, mask | bit))
        for nw, nv, nmask in updates:
            existing = states.get(nw)
            if existing is None or nv > existing[0]:
                states[nw] = (nv, nmask)

        # Prune dominated states (higher weight with <= value)
        pruned: dict[int, tuple[int, int]] = {}
        best_so_far = -1
        for wt in sorted(states):
            val, mask = states[wt]
            if val > best_so_far:
                pruned[wt] = (val, mask)
                best_so_far = val
        states = pruned

    _, best_mask = max(states.values(), key=lambda pair: pair[0])
    return [items[i]["id"] for i in range(len(items)) if best_mask & (1 << i)]
''',
        ),
    ]

    def __init__(self) -> None:
        self._call_index = 0

    def complete(self, system_prompt: str, user_prompt: str, temperature: float | None = None) -> str:
        # Handle critic requests vs. mutator requests
        if "DIAGNOSTIC_CRITIC" in system_prompt:
            return json.dumps(
                {
                    "root_causes": [
                        "Current heuristic leaves optimality gap on multi-item trade-off cases.",
                        "Suboptimal item selection order causes capacity underutilization.",
                    ],
                    "action_plan": "Upgrade algorithm from greedy heuristic toward exact or pruned dynamic programming.",
                    "expected_gain": "Higher optimality ratio across validation and holdout splits.",
                    "risk_level": "low",
                },
                ensure_ascii=False,
            )

        stage_idx = min(self._call_index, len(self._EVOLUTION_STAGES) - 1)
        self._call_index += 1
        summary, code = self._EVOLUTION_STAGES[stage_idx]
        return f"SUMMARY: {summary}\n```python\n{code}\n```"


def extract_python_code(text: str) -> str:
    """Extract Python source code from a markdown fenced block or raw text."""
    match = re.search(r"```(?:python|py)?\s*\n(.*?)```", text, flags=re.DOTALL | re.IGNORECASE)
    if match:
        return match.group(1).strip() + "\n"
    return text.strip() + "\n"


def build_provider(config: LLMConfig) -> LLMProvider:
    name = config.provider.lower().strip()
    if name == "mock":
        return MockHeuristicProvider()
    if name == "gemini":
        return GeminiProvider(config)
    if name == "openai":
        return OpenAIProvider(config)
    if name == "research":
        return ResearchProvider(config)
    raise ProviderError(
        f"Unsupported LLM provider '{config.provider}'. Use mock, gemini, openai, or research."
    )
