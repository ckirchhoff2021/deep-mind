"""Unified AgentRuntime protocol, TurnContext, prompt assembly, and mention extraction."""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Protocol

from multi_agents.models import AgentProfile, SessionMessage, SessionRecord, SkillInfo, ToolTrace
from multi_agents.sandbox.board import SharedBoard
from multi_agents.sandbox.environment import AgentSandbox
from multi_agents.skills.tool_loader import ToolSpec

EventEmitter = Callable[[dict[str, Any]], Awaitable[None]]

VERIFICATION_PROMPT_ADDON = """
## 交叉验证实证要求（严格遵守）
1. 优先采集实证：如果共享黑板上有代码/脚本产物且你拥有 `copy_artifact` 与 `run_shell` 权限，先复制到你的独立沙箱运行验证；如果是文字方案或事实结论，先调用 `shared_board_read` 或 `web_search` 核实。
2. 在回复末尾必须输出以下标准结构化验证区块（严格合法 JSON）：
```verification
{
  "target_agent": "被验证的 Agent ID（如 engineer / architect / all）",
  "verdict": "PASS | NEEDS_REVISION | DISPUTE",
  "confidence": 0.85,
  "summary": "一句话总结核心核验结果",
  "evidence": ["具体实证 1（命令输出/文件依据/出处）"],
  "issues": ["待修复问题或争议点（PASS 时为空数组）"]
}
```
"""


@dataclass
class TurnContext:
    session: SessionRecord
    round_num: int
    phase: str
    instruction: str
    transcript: list[SessionMessage]
    participants: list[AgentProfile]
    sandbox: AgentSandbox
    shared_board: SharedBoard
    tools: list[ToolSpec]
    mounted_skills: list[SkillInfo] = field(default_factory=list)
    kb_context_hits: list[dict[str, Any]] = field(default_factory=list)
    max_tool_steps: int = 8


@dataclass
class TurnResult:
    content: str
    runtime_used: str
    model_used: str
    tool_traces: list[ToolTrace] = field(default_factory=list)
    mentions: list[str] = field(default_factory=list)


class AgentRuntime(Protocol):
    runtime_name: str

    async def run_turn(
        self,
        agent: AgentProfile,
        context: TurnContext,
        emit: EventEmitter,
        cancel_event: asyncio.Event,
    ) -> TurnResult:
        ...


def extract_mentions(text: str, valid_agent_ids: list[str]) -> list[str]:
    if not text or not valid_agent_ids:
        return []
    valid_set = set(valid_agent_ids)
    found: list[str] = []
    for match in re.finditer(r"@([a-zA-Z0-9_\-]+)", text):
        candidate = match.group(1)
        if candidate in valid_set and candidate not in found:
            found.append(candidate)
    return found


def build_system_prompt(agent: AgentProfile, context: TurnContext) -> str:
    roster_lines = [
        f"- @{p.id}（{p.name} / {p.title or p.stance}）：{p.description}"
        for p in context.participants
    ]
    sections = [
        f"# 你的身份\n名称：{agent.name} (`@{agent.id}`)\n角色定位：{agent.title or agent.stance}\n立场：{agent.stance}",
        agent.system_prompt.strip(),
        "# 独立运行环境说明\n"
        f"- 隔离工作区：`{context.sandbox.workspace_dir}`（只能访问该沙箱内路径，严禁越界）\n"
        f"- 权限级别：`{agent.permission_mode}`\n"
        f"- 绑定 Python 解释器：`{context.sandbox.python_executable}`\n"
        + (
            f"- 已挂载只读目标工作区：`{context.session.workdir}`（可用 `project_list`/`project_read`/`project_grep` 检索项目上下文，切勿假设能直接改写目标目录）\n"
            if context.session.workdir
            else ""
        )
        + "- 如需查阅外接知识库（如 `deep_research`），可调用 `kb_list` / `kb_search` / `kb_read` 获取一手资料。\n"
        "- 如需与其他 Agent 交换大段材料或待验证代码，请使用 `shared_board_write` / `publish_artifact` / `copy_artifact`。",
        "# 参会团队成员（可用 @agent_id 点名互动或质询）\n" + "\n".join(roster_lines),
    ]

    if context.mounted_skills:
        skill_lines = [
            f"- `{sk.id}` ({sk.name}): {sk.description} — 需要时调用 `read_skill(skill_id='{sk.id}')` 加载完整指引"
            for sk in context.mounted_skills
        ]
        sections.append("# 已挂载的公共技能\n" + "\n".join(skill_lines))

    if context.phase in {"verification", "re_verification", "critique"} or agent.stance == "verifier":
        sections.append(VERIFICATION_PROMPT_ADDON.strip())

    return "\n\n".join(sections)


def format_transcript_for_agent(
    agent: AgentProfile, context: TurnContext, max_messages: int = 24
) -> str:
    lines = [
        f"## 协作任务目标\n{context.session.goal}",
        f"## 当前轮次与阶段\nRound {context.round_num}/{context.session.max_rounds} — 阶段：`{context.phase}`",
    ]

    board_entries = context.shared_board.list_entries()
    if board_entries:
        board_str = ", ".join(f"{e['kind']}:{e['name']}(by {e['author']})" for e in board_entries[:20])
        lines.append(f"## 共享黑板与待验证产物\n{board_str}")

    if context.kb_context_hits:
        kb_lines = []
        for hit in context.kb_context_hits[:3]:
            snip = (hit.get("snippets") or [""])[0][:240]
            kb_lines.append(
                f"- `[{hit['kb_id']}] {hit['rel_path']}` — **{hit['title']}** (相关度 {hit['score']})\n"
                f"  摘录：{snip}"
            )
        lines.append(
            "## 外接知识库自动预检索参考（可直接调用 `kb_read` 深读全文或 `kb_search` 扩展检索）\n"
            + "\n".join(kb_lines)
        )

    if context.transcript:
        recent = context.transcript[-max_messages:]
        history_parts: list[str] = []
        for msg in recent:
            tag = "你" if msg.sender_id == agent.id else f"{msg.sender_name}(@{msg.sender_id})"
            snippet = msg.content if len(msg.content) <= 3500 else msg.content[:3500] + "\n...[已截断]"
            history_parts.append(f"### [R{msg.round_num}·{msg.phase}] {tag}\n{snippet}")
        lines.append("## 讨论历史\n" + "\n\n".join(history_parts))

    lines.append(f"## 本轮具体指令\n{context.instruction}")
    return "\n\n".join(lines)
