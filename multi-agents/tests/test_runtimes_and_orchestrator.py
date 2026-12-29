"""Offline tests for NativeOpenAIRuntime, DeepAgentsRuntime, and DiscussionOrchestrator."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult

from multi_agents.config import AppSettings
from multi_agents.container import AppContainer
from multi_agents.models import HumanInterjectRequest, SessionRecord
from multi_agents.runtimes.deepagents_runtime import DeepAgentsRuntime
from multi_agents.runtimes.native_openai import NativeOpenAIRuntime


# --- Mock AsyncOpenAI Streaming Client ---
class _FakeStream:
    def __init__(self, chunks: list[Any]) -> None:
        self._chunks = chunks

    def __aiter__(self):
        self._iter = iter(self._chunks)
        return self

    async def __anext__(self):
        try:
            return next(self._iter)
        except StopIteration:
            raise StopAsyncIteration


def _text_chunk(text: str):
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=text, tool_calls=None))]
    )


def _tool_call_chunk(call_id: str, name: str, arguments: str):
    tc = SimpleNamespace(
        index=0,
        id=call_id,
        function=SimpleNamespace(name=name, arguments=arguments),
    )
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=None, tool_calls=[tc]))]
    )


class _ScriptedAsyncOpenAIClient:
    def __init__(self, script_fn):
        self._script_fn = script_fn
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    async def _create(self, **kwargs):
        chunks = self._script_fn(kwargs)
        return _FakeStream(chunks)


# --- Offline Fake LangChain ChatModel for DeepAgentsRuntime ---
class _OfflineVerifierChatModel(BaseChatModel):
    responses: list[str]
    call_idx: int = 0

    @property
    def _llm_type(self) -> str:
        return "offline-fake"

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: Any = None,
        **kwargs: Any,
    ) -> ChatResult:
        idx = min(self.call_idx, len(self.responses) - 1)
        self.call_idx += 1
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content=self.responses[idx]))])


def _make_settings(tmp_path: Path) -> AppSettings:
    proj = Path(__file__).resolve().parents[1]
    return AppSettings(
        project_root=proj,
        research_cli_root=tmp_path / "no_rc",
        data_dir=tmp_path / "data",
    )


def test_mixed_dual_runtime_propose_verify_revision_convergence(tmp_path: Path):
    """Tests NativeOpenAIRuntime (with real sandbox tool call) + DeepAgentsRuntime (verifier) in ONE session!"""
    asyncio.run(_run_mixed_dual_runtime(tmp_path))


async def _run_mixed_dual_runtime(tmp_path: Path):
    settings = _make_settings(tmp_path)
    native_turn_counter = {"n": 0}

    def native_script(kwargs):
        msgs = kwargs["messages"]
        sys_prompt = msgs[0]["content"]
        # Moderator synthesis
        if "名称：主持人" in sys_prompt:
            return [_text_chunk("最终结论：经过工程师修订与 DeepAgents 复核员实证通过，方案已验收。")]

        # Engineer turn: first step calls workspace_write tool, second step replies
        if msgs[-1]["role"] != "tool" and native_turn_counter["n"] == 0:
            native_turn_counter["n"] += 1
            return [
                _tool_call_chunk(
                    "call_w1",
                    "workspace_write",
                    '{"rel_path": "solution.py", "content": "print(42)\\n"}',
                )
            ]
        if msgs[-1]["role"] == "tool":
            return [_text_chunk("我已在独立沙箱写出 solution.py，请 @verifier 核验。")]
        return [_text_chunk("我已按核验意见补齐边界处理并更新方案。")]

    native_rt = NativeOpenAIRuntime(
        settings,
        client_factory=lambda cfg: _ScriptedAsyncOpenAIClient(native_script),
    )

    # DeepAgents verifier returns NEEDS_REVISION on round 2, then PASS on round 4!
    verifier_model = _OfflineVerifierChatModel(
        responses=[
            (
                "初步检查发现缺少边界用例。\n"
                "```verification\n"
                '{"target_agent": "engineer", "verdict": "NEEDS_REVISION", "confidence": 0.88, '
                '"summary": "缺少空输入边界处理", "evidence": ["检查了 solution.py"], "issues": ["补齐空输入检查"]}\n'
                "```"
            ),
            (
                "复测全部通过！\n"
                "```verification\n"
                '{"target_agent": "engineer", "verdict": "PASS", "confidence": 0.96, '
                '"summary": "修订版已验证通过", "evidence": ["边界检查完整"], "issues": []}\n'
                "```"
            ),
        ]
    )
    deepagents_rt = DeepAgentsRuntime(
        settings,
        chat_model_factory=lambda cfg, ag: verifier_model,
    )

    container = AppContainer(
        settings=settings,
        native_runtime=native_rt,
        deepagents_runtime=deepagents_rt,
    )

    session = SessionRecord(
        title="双运行时混排验证",
        goal="编写 solution.py 并通过交叉验证",
        mode="propose_verify",
        default_runtime="native_openai",
        agent_ids=["engineer", "verifier", "moderator"],
        agent_runtime_overrides={"verifier": "deepagents"},
        max_rounds=6,
    )
    container.store.create_session(session)

    events: list[dict[str, Any]] = []
    q = container.orchestrator.subscribe(session.id)

    async def _drain():
        while True:
            ev = await q.get()
            events.append(ev)
            if ev.get("type") in {"session_complete", "session_error"}:
                break

    drain_task = asyncio.create_task(_drain())
    final = await container.orchestrator.run_session(session.id)
    await asyncio.wait_for(drain_task, timeout=10.0)

    assert final.status == "completed"
    assert final.consensus_reached is True
    assert "最终结论" in final.final_summary

    messages = container.store.list_messages(session.id)
    runtimes_used = {m.runtime_used for m in messages}
    assert "native_openai" in runtimes_used
    assert "deepagents" in runtimes_used

    # Verify engineer's isolated sandbox actually got solution.py via tool call!
    eng_agent = container.store.get_agent("engineer")
    assert eng_agent is not None
    eng_sb = container.sandbox_mgr.get_sandbox(session.id, eng_agent)
    assert "print(42)" in eng_sb.read_file("solution.py")

    # Verify two structured verification records: NEEDS_REVISION -> PASS
    vers = container.store.list_verifications(session.id)
    assert [v.verdict for v in vers] == ["NEEDS_REVISION", "PASS"]
    assert any(e["type"] == "tool_call" and e["tool_name"] == "workspace_write" for e in events)


def test_free_chat_mention_routing_and_human_interject(tmp_path: Path):
    asyncio.run(_run_free_chat_test(tmp_path))


async def _run_free_chat_test(tmp_path: Path):
    settings = _make_settings(tmp_path)

    def chat_script(kwargs):
        sys_p = kwargs["messages"][0]["content"]
        if "架构师" in sys_p:
            return [_text_chunk("架构观点已就绪，请 @critic 指出潜在缺陷。")]
        return [_text_chunk("收到点名，我建议增加重试幂等键。")]

    native_rt = NativeOpenAIRuntime(
        settings,
        client_factory=lambda cfg: _ScriptedAsyncOpenAIClient(chat_script),
    )
    container = AppContainer(settings=settings, native_runtime=native_rt)

    session = SessionRecord(
        title="自由点名测试",
        goal="讨论任务队列设计",
        mode="free_chat",
        default_runtime="native_openai",
        agent_ids=["architect", "critic"],
        max_rounds=2,
    )
    container.store.create_session(session)
    final = await container.orchestrator.run_session(session.id)
    assert final.status == "completed"

    msgs = container.store.list_messages(session.id)
    discussion_msgs = [m for m in msgs if m.phase == "free_chat"]
    assert [m.sender_id for m in discussion_msgs] == ["architect", "critic"]
    assert "critic" in msgs[0].mentions
    assert msgs[-1].phase == "synthesis"
    assert final.conclusion is not None
    assert final.conclusion.overview
    assert final.conclusion.action_items[0].owner_agent_id == "critic"

    # Human interjection targeting @architect without auto-resume
    hmsg = await container.orchestrator.interject_human(
        session.id,
        HumanInterjectRequest(content="请 @architect 补充监控指标", resume_discussion=False),
    )
    assert hmsg.sender_type == "human"
    assert hmsg.mentions == ["architect"]
