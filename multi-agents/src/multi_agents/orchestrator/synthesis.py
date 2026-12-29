"""Structured, fault-tolerant final synthesis shared by every collaboration mode."""

from __future__ import annotations

import json
import re
from typing import Any

from multi_agents.models import (
    AgentProfile,
    ConclusionActionItem,
    ConclusionArtifact,
    ConclusionEvidence,
    DiscussionConclusion,
    SessionRecord,
    VerificationRecord,
)

SYNTHESIS_OUTPUT_INSTRUCTION = (
    "\n\n请先输出可直接阅读的 Markdown 总结，再在末尾附加一个 ```conclusion JSON 代码块。"
    "JSON 必须严格使用以下结构，不要输出额外解释：\n"
    "{\n"
    '  "overview": "一段可直接决策的结论速览",\n'
    '  "consensus": ["已形成的共识"],\n'
    '  "disagreements": ["仍未解决的分歧或风险"],\n'
    '  "action_items": [{"title": "具体行动", "owner_agent_id": "参会角色ID", '
    '"basis": "采取该行动的讨论或验证依据", "status": "pending"}],\n'
    '  "evidence": [{"text": "关键证据", "source": "来源角色或验证说明"}]\n'
    "}\n"
    "行动项必须可执行并优先指定真实参会角色；状态只能是 pending、in_progress、completed、blocked。"
    "没有共识、分歧或后续行动时使用空数组，不要编造证据。"
)

_CONCLUSION_BLOCK_RE = re.compile(
    r"\n?```conclusion(?:\s+json)?\s*\n([\s\S]*?)\n```\s*$",
    re.IGNORECASE,
)
_VALID_ACTION_STATUSES = {"pending", "in_progress", "completed", "blocked"}


def _string_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item).strip() for item in value if str(item).strip()]


def _parse_conclusion(raw_summary: str) -> tuple[str, dict[str, Any]]:
    text = (raw_summary or "").strip()
    match = _CONCLUSION_BLOCK_RE.search(text)
    if match:
        try:
            parsed = json.loads(match.group(1))
        except json.JSONDecodeError:
            parsed = None
        if isinstance(parsed, dict):
            return text[: match.start()].strip(), parsed
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return text, {}
    if isinstance(parsed, dict) and any(
        key in parsed for key in ("overview", "consensus", "action_items")
    ):
        return str(parsed.get("markdown") or parsed.get("overview") or "").strip(), parsed
    return text, {}


def build_discussion_conclusion(
    *,
    session: SessionRecord,
    raw_summary: str,
    synthesizer: AgentProfile,
    participants: list[AgentProfile],
    verifications: list[VerificationRecord],
    board_files: list[dict[str, Any]],
) -> tuple[str, DiscussionConclusion]:
    """Parse model structure when present and always supply a useful traceable fallback."""
    final_summary, parsed = _parse_conclusion(raw_summary)
    agent_map = {agent.id: agent for agent in participants}
    agent_by_name = {agent.name: agent for agent in participants}

    overview = str(parsed.get("overview") or "").strip()
    if not overview:
        overview = final_summary[:800].strip() or "本次讨论已结束，未生成额外总结。"
    if not final_summary:
        final_summary = overview

    consensus = _string_list(parsed.get("consensus"))
    if not consensus:
        consensus = list(
            dict.fromkeys(
                v.summary.strip()
                for v in verifications
                if v.verdict == "PASS" and v.summary.strip()
            )
        )

    disagreements = _string_list(parsed.get("disagreements"))
    if not disagreements:
        disagreements = list(
            dict.fromkeys(
                issue.strip()
                for v in verifications
                if v.verdict != "PASS"
                for issue in v.issues
                if issue.strip()
            )
        )

    action_items: list[ConclusionActionItem] = []
    raw_actions = parsed.get("action_items")
    if isinstance(raw_actions, list):
        for raw in raw_actions:
            if isinstance(raw, str) and raw.strip():
                raw = {"title": raw.strip()}
            if not isinstance(raw, dict):
                continue
            title = str(raw.get("title") or raw.get("action") or "").strip()
            if not title:
                continue
            owner_id = str(
                raw.get("owner_agent_id") or raw.get("owner_id") or raw.get("owner") or ""
            ).strip()
            owner = agent_map.get(owner_id) or agent_by_name.get(owner_id)
            status = str(raw.get("status") or "pending")
            if status not in _VALID_ACTION_STATUSES:
                status = "pending"
            action_items.append(
                ConclusionActionItem(
                    title=title,
                    owner_agent_id=owner.id if owner else owner_id,
                    owner_name=owner.name if owner else "",
                    basis=str(raw.get("basis") or raw.get("rationale") or "").strip(),
                    status=status,  # type: ignore[arg-type]
                )
            )

    if not action_items and session.plan:
        for milestone in session.plan.milestones:
            if milestone.status == "completed":
                continue
            owner_id = next(iter(milestone.assigned_agent_ids), synthesizer.id)
            owner = agent_map.get(owner_id, synthesizer)
            action_items.append(
                ConclusionActionItem(
                    title=f"推进里程碑：{milestone.title}",
                    owner_agent_id=owner.id,
                    owner_name=owner.name,
                    basis=milestone.summary or milestone.objective,
                    status="blocked" if milestone.status == "blocked" else "pending",
                )
            )
        for topic in session.plan.topics:
            if topic.status == "completed":
                continue
            owner_id = next(iter(topic.participant_agent_ids), synthesizer.id)
            owner = agent_map.get(owner_id, synthesizer)
            action_items.append(
                ConclusionActionItem(
                    title=f"继续收敛话题：{topic.title}",
                    owner_agent_id=owner.id,
                    owner_name=owner.name,
                    basis=topic.summary or topic.focus,
                )
            )
    if not action_items and not session.plan:
        action_items.append(
            ConclusionActionItem(
                title="确认结论并落实后续行动",
                owner_agent_id=synthesizer.id,
                owner_name=synthesizer.name,
                basis=overview,
            )
        )

    evidence: list[ConclusionEvidence] = []
    seen_evidence: set[str] = set()

    def add_evidence(text: str, source: str = "", reference_id: str | None = None) -> None:
        clean = text.strip()
        if not clean or clean in seen_evidence:
            return
        seen_evidence.add(clean)
        evidence.append(ConclusionEvidence(text=clean, source=source, reference_id=reference_id))

    raw_evidence = parsed.get("evidence")
    if isinstance(raw_evidence, list):
        for raw in raw_evidence:
            if isinstance(raw, str):
                add_evidence(raw)
            elif isinstance(raw, dict):
                add_evidence(
                    str(raw.get("text") or raw.get("evidence") or ""),
                    str(raw.get("source") or ""),
                )
    for verification in verifications:
        for item in verification.evidence:
            add_evidence(
                item,
                f"{verification.verifier_name} · {verification.verdict}",
                verification.id,
            )
        if not verification.evidence and verification.summary:
            add_evidence(
                verification.summary,
                f"{verification.verifier_name} · {verification.verdict}",
                verification.id,
            )

    artifacts = [
        ConclusionArtifact(
            kind="note" if item.get("kind") == "note" else "artifact",
            name=str(item.get("name") or ""),
            author=str(item.get("author") or ""),
            updated_at=str(item.get("updated_at") or ""),
            size=int(item.get("size") or 0),
        )
        for item in board_files
        if item.get("name")
    ]

    return final_summary, DiscussionConclusion(
        overview=overview,
        consensus=consensus,
        disagreements=disagreements,
        action_items=action_items,
        evidence=evidence[:16],
        artifacts=artifacts,
    )
