"""Tests for reusing research-cli's environment and OpenAI-compatible API."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from rsi_cli.cli import main as cli_main
from rsi_cli.config import LLMConfig, RSIConfig
from rsi_cli.llm.providers import ResearchProvider, build_provider


class FakeResponse:
    def __enter__(self) -> "FakeResponse":
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def __iter__(self):
        yield b'data: {"choices": [{"delta": {"content": "o"}}]}\n\n'
        yield b'data: {"choices": [{"delta": {"content": "k"}}]}\n\n'
        yield b'data: [DONE]\n\n'


class TestResearchProvider(unittest.TestCase):
    @patch("rsi_cli.llm.providers.urllib.request.urlopen")
    def test_loads_brain_environment_and_calls_compatible_api(self, mock_urlopen) -> None:
        mock_urlopen.return_value = FakeResponse()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            env_file = root / "research-cli" / ".env"
            env_file.parent.mkdir()
            env_file.write_text(
                "BRAIN_API_KEY=test-key\n"
                "BRAIN_API_URL=https://example.com/api/v3\n"
                "BRAIN_MODEL_NAME=test-model\n",
                encoding="utf-8",
            )
            module_file = root / "deep-mind" / "rsi-cli" / "src" / "rsi_cli" / "llm" / "providers.py"
            config = LLMConfig(provider="research", model="")
            with patch("rsi_cli.llm.providers.__file__", str(module_file)):
                with patch.dict(os.environ, {}, clear=True):
                    provider = build_provider(config)
                    self.assertIsInstance(provider, ResearchProvider)
                    self.assertEqual(provider.complete("system", "user"), "ok")

        request = mock_urlopen.call_args.args[0]
        self.assertEqual(request.full_url, "https://example.com/api/v3/chat/completions")
        self.assertEqual(request.get_header("Authorization"), "Bearer test-key")
        payload = json.loads(request.data.decode("utf-8"))
        self.assertEqual(payload["model"], "test-model")
        self.assertIs(payload["stream"], True)
        self.assertEqual(payload["messages"][0]["content"], "system")

    def test_prefers_optimizer_profile_when_available(self) -> None:
        environment = {
            "OPTIMIZER_API_KEY": "optimizer-key",
            "OPTIMIZER_API_URL": "https://optimizer.example.com/v1",
            "OPTIMIZER_MODEL_NAME": "optimizer-model",
        }
        with patch.dict(os.environ, environment, clear=True):
            provider = build_provider(LLMConfig(provider="research", model=""))
        self.assertEqual(provider.config.api_key_env, "OPTIMIZER_API_KEY")
        self.assertEqual(provider.config.base_url, "https://optimizer.example.com/v1")
        self.assertEqual(provider.config.model, "optimizer-model")

    def test_cli_init_defaults_to_research_and_saves_env_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp) / "project"
            env_file = Path(tmp) / "research.env"
            env_file.write_text("", encoding="utf-8")
            self.assertEqual(
                cli_main(["init", str(project), "--env-file", str(env_file)]), 0
            )
            config = RSIConfig.load(project / "rsi.config.json")
            self.assertEqual(config.llm.provider, "research")
            self.assertEqual(config.llm.api_key_env, "OPTIMIZER_API_KEY")
            self.assertEqual(config.llm.model, "")
            self.assertEqual(config.llm.timeout_sec, 300.0)
            self.assertEqual(config.llm.env_file, str(env_file))


if __name__ == "__main__":
    unittest.main()
