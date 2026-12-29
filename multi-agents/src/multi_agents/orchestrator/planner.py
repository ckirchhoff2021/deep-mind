"""Meta-Planner: breaks complex goals into verified milestones and dynamically designs specialist roles."""

from __future__ import annotations

import json
import re
from typing import Any, Awaitable, Callable

from openai import AsyncOpenAI

from multi_agents.config import AppSettings
from multi_agents.models import (
    AgentProfile,
    ExecutionPlan,
    KnowledgeBaseRecord,
    MilestoneSpec,
    SkillInfo,
    TopicSpec,
    utc_now_iso,
)
from multi_agents.skills.tool_loader import BUILTIN_TOOL_METADATA

PlannerLLMCallable = Callable[[str, str], Awaitable[str]]

VALID_STANCES = {"proposer", "builder", "researcher", "verifier", "moderator", "custom"}
VALID_PERMS = {"readonly", "workspace_rw", "shell_exec"}
ALL_BUILTIN_TOOL_NAMES = {t["name"] for t in BUILTIN_TOOL_METADATA}


def _extract_json_payload(raw_text: str) -> dict[str, Any] | None:
    text = (raw_text or "").strip()
    fenced = re.search(r"```(?:json)?\s*\n([\s\S]*?)\n```", text, re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            text = text[start : end + 1]
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _sanitize_role(
    raw: dict[str, Any],
    *,
    valid_skill_ids: set[str],
    valid_tool_names: set[str],
) -> AgentProfile | None:
    raw_id = str(raw.get("id") or raw.get("name") or "").strip().lower()
    clean_id = re.sub(r"[^a-z0-9_\-]", "_", raw_id).strip("_")
    if not clean_id:
        return None

    stance = str(raw.get("stance") or "custom").lower()
    if stance not in VALID_STANCES:
        stance = "custom"

    perm = str(raw.get("permission_mode") or "workspace_rw").lower()
    if perm not in VALID_PERMS:
        perm = "workspace_rw"

    skills = [str(s) for s in (raw.get("skills") or []) if str(s) in valid_skill_ids]
    raw_tools = [str(t) for t in (raw.get("tools") or []) if str(t) in valid_tool_names]
    if perm == "readonly":
        raw_tools = [t for t in raw_tools if t not in {"workspace_write", "workspace_delete", "run_shell", "publish_artifact"}]
    elif perm == "workspace_rw":
        raw_tools = [t for t in raw_tools if t != "run_shell"]

    if not raw_tools:
        raw_tools = ["workspace_list", "workspace_read", "shared_board_list", "shared_board_read", "shared_board_write", "read_skill", "kb_search", "kb_read"]
        if perm in {"workspace_rw", "shell_exec"}:
            raw_tools.extend(["workspace_write", "publish_artifact", "copy_artifact"])
        if perm == "shell_exec":
            raw_tools.append("run_shell")

    model_tier = str(raw.get("model_tier") or ("brain" if stance in {"builder", "proposer", "moderator"} else "lite")).lower()
    if model_tier not in {"brain", "lite", "small", "optimizer", "vision", "local"}:
        model_tier = "brain"

    prompt = str(raw.get("system_prompt") or f"你是 {raw.get('name', clean_id)}，围绕当前里程碑产出可验证的高质量成果。").strip()

    return AgentProfile(
        id=clean_id,
        name=str(raw.get("name") or clean_id)[:80],
        title=str(raw.get("title") or stance.title())[:80],
        stance=stance,  # type: ignore[arg-type]
        avatar=str(raw.get("avatar") or "🧠")[:8],
        color=str(raw.get("color") or "#0ea5e9")[:20],
        description=str(raw.get("description") or "")[:240],
        system_prompt=prompt,
        runtime="inherit",
        model_tier=model_tier,
        permission_mode=perm,  # type: ignore[arg-type]
        skills=skills,
        tools=raw_tools,
        is_builtin=False,
    )


class MetaPlanner:
    """Plans complex tasks into verified milestones and designs/spawns tailored specialist roles."""

    def __init__(
        self,
        settings: AppSettings,
        *,
        llm_caller: PlannerLLMCallable | None = None,
    ) -> None:
        self.settings = settings
        self._llm_caller = llm_caller or self._default_llm_call

    async def _default_llm_call(self, system_prompt: str, user_prompt: str) -> str:
        model_cfg = self.settings.resolve_model("brain")
        if not model_cfg.configured:
            raise RuntimeError("BRAIN LLM tier is not configured for MetaPlanner.")
        client = AsyncOpenAI(
            api_key=model_cfg.api_key or "EMPTY",
            base_url=model_cfg.base_url,
            timeout=120.0,
        )
        resp = await client.chat.completions.create(
            model=model_cfg.model_name,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.25,
        )
        return (resp.choices[0].message.content or "").strip()

    async def create_plan(
        self,
        *,
        goal: str,
        existing_agents: list[AgentProfile],
        skills: list[SkillInfo],
        knowledge_bases: list[KnowledgeBaseRecord],
        approved_external_tools: list[str] | None = None,
        workdir: str | None = None,
        max_milestones: int = 5,
        max_topics: int = 4,
    ) -> tuple[ExecutionPlan, list[AgentProfile]]:
        valid_skill_ids = {s.id for s in skills}
        valid_tools = set(ALL_BUILTIN_TOOL_NAMES) | set(approved_external_tools or [])

        existing_summary = "\n".join(
            f"- {a.id} ({a.name} / stance={a.stance} / perm={a.permission_mode}): {a.description}"
            for a in existing_agents
        )
        skills_summary = "\n".join(
            f"- {s.id}: {s.description[:100]}" for s in skills[:35]
        )
        kbs_summary = "\n".join(
            f"- {kb.id} ({kb.name}, {kb.doc_count} docs): {kb.description[:100]}"
            for kb in knowledge_bases
            if kb.enabled
        )

        sys_prompt = (
            "你是多 Agent 自治系统的总架构规划师（Meta-Planner）。\n"
            "你的任务是将用户的复杂目标拆解为清晰、有序、可实证验收的里程碑（Milestones），"
            "并拆出可分别讨论、质询和收敛的话题（Topics）。\n"
            "规则：\n"
            "1. 优先复用已有角色；如果任务涉及特定细分专业领域（例如安全审计、压测调优、算法数学推导、行业文献考据），"
            "可以在 `dynamic_roles` 中设计 1-3 个新的专属临时角色，并为其匹配最相关的公共技能 ID 与最小必要权限。\n"
            "2. 每个里程碑必须有清晰的 `acceptance_criteria`（可验证的验收标准），且至少指定 1 名 `assigned_agent_ids` 与 1 名不同的 `verifier_agent_ids`。\n"
            "3. 每个话题必须有独立标题、具体讨论焦点和参与角色；参与角色只能使用已有或动态角色 ID，留空表示全体参与。\n"
            "4. 严格只输出一个合法 JSON 对象，不要包含额外解释文本。"
        )
        user_prompt = (
            f"## 用户复杂任务目标\n{goal}\n\n"
            f"## 挂载目标工作区\n{workdir or '无（纯独立沙箱模式）'}\n\n"
            f"## 现有常驻角色\n{existing_summary}\n\n"
            f"## 可用公共技能 ID\n{skills_summary or '无'}\n\n"
            f"## 已接入外部知识库\n{kbs_summary or '无'}\n\n"
            f"## 输出 JSON 格式（最多 {max_milestones} 个里程碑、{max_topics} 个话题）\n"
            "```json\n"
            "{\n"
            '  "rationale": "整体拆解思路与角色分工说明",\n'
            '  "dynamic_roles": [\n'
            "    {\n"
            '      "id": "domain_specialist",\n'
            '      "name": "领域专家",\n'
            '      "title": "Domain Specialist",\n'
            '      "stance": "builder | researcher | verifier | proposer",\n'
            '      "avatar": "🔬",\n'
            '      "color": "#06b6d4",\n'
            '      "description": "一句话职责",\n'
            '      "system_prompt": "详细人设与实证规范",\n'
            '      "permission_mode": "readonly | workspace_rw | shell_exec",\n'
            '      "model_tier": "brain | lite",\n'
            '      "skills": ["cross-verification"],\n'
            '      "tools": ["workspace_list", "workspace_read", "kb_search", "kb_read", "shared_board_write"]\n'
            "    }\n"
            "  ],\n"
            '  "milestones": [\n'
            "    {\n"
            '      "id": "m1",\n'
            '      "title": "阶段标题",\n'
            '      "objective": "具体阶段目标",\n'
            '      "acceptance_criteria": ["可实证检查的标准1", "标准2"],\n'
            '      "assigned_agent_ids": ["architect", "researcher"],\n'
            '      "verifier_agent_ids": ["critic"],\n'
            '      "expected_deliverables": ["design_spec.md"]\n'
            "    }\n"
            "  ],\n"
            '  "topics": [\n'
            "    {\n"
            '      "id": "t1",\n'
            '      "title": "可独立收敛的讨论话题",\n'
            '      "focus": "本话题需要质询、修订并收敛的具体问题",\n'
            '      "participant_agent_ids": ["architect", "critic"]\n'
            "    }\n"
            "  ]\n"
            "}\n"
            "```"
        )

        parsed: dict[str, Any] | None = None
        try:
            raw = await self._llm_caller(sys_prompt, user_prompt)
            parsed = _extract_json_payload(raw)
        except Exception:
            parsed = None

        raw_milestones = parsed.get("milestones") if parsed else None
        raw_topics = parsed.get("topics") if parsed else None
        if not parsed or not any(
            isinstance(items, list) and items for items in (raw_milestones, raw_topics)
        ):
            fallback = self._fallback_plan(goal, existing_agents)
            fallback.topics = self._topics_from_milestones(fallback.milestones, max_topics)
            return fallback, []

        existing_ids = {a.id for a in existing_agents}
        dynamic_roles: list[AgentProfile] = []
        for raw_role in parsed.get("dynamic_roles") or []:
            if not isinstance(raw_role, dict):
                continue
            role = _sanitize_role(
                raw_role,
                valid_skill_ids=valid_skill_ids,
                valid_tool_names=valid_tools,
            )
            if role and role.id not in existing_ids and all(r.id != role.id for r in dynamic_roles):
                dynamic_roles.append(role)

        all_valid_agent_ids = existing_ids | {r.id for r in dynamic_roles}
        fallback_exec = next((a.id for a in existing_agents if a.stance in {"builder", "proposer"}), existing_agents[0].id)
        fallback_ver = next((a.id for a in existing_agents if a.stance == "verifier"), existing_agents[-1].id)

        milestones: list[MilestoneSpec] = []
        milestone_items = raw_milestones if isinstance(raw_milestones, list) else []
        for idx, raw_m in enumerate(milestone_items[:max_milestones], start=1):
            if not isinstance(raw_m, dict):
                continue
            assigned = [aid for aid in (raw_m.get("assigned_agent_ids") or []) if aid in all_valid_agent_ids]
            verifiers = [aid for aid in (raw_m.get("verifier_agent_ids") or []) if aid in all_valid_agent_ids]
            if not assigned:
                assigned = [fallback_exec]
            if not verifiers:
                verifiers = [fallback_ver] if fallback_ver not in assigned else [a.id for a in existing_agents if a.id not in assigned][:1] or [fallback_ver]

            milestones.append(
                MilestoneSpec(
                    id=re.sub(r"[^a-zA-Z0-9_\-]", "_", str(raw_m.get("id") or f"m{idx}")),
                    title=str(raw_m.get("title") or f"里程碑 {idx}")[:140],
                    objective=str(raw_m.get("objective") or goal),
                    acceptance_criteria=[str(c).strip() for c in (raw_m.get("acceptance_criteria") or []) if str(c).strip()] or ["输出完整产物并通过独立实证验证"],
                    assigned_agent_ids=assigned,
                    verifier_agent_ids=verifiers,
                    expected_deliverables=[str(d).strip() for d in (raw_m.get("expected_deliverables") or []) if str(d).strip()],
                )
            )

        topics: list[TopicSpec] = []
        seen_topic_ids: set[str] = set()
        topic_items = raw_topics if isinstance(raw_topics, list) else []
        for idx, raw_t in enumerate(topic_items[:max_topics], start=1):
            if not isinstance(raw_t, dict):
                continue
            topic_id = re.sub(r"[^a-zA-Z0-9_\-]", "_", str(raw_t.get("id") or f"t{idx}"))[:64]
            if not topic_id or topic_id in seen_topic_ids:
                continue
            seen_topic_ids.add(topic_id)
            participant_ids = list(dict.fromkeys(
                aid for aid in (raw_t.get("participant_agent_ids") or []) if aid in all_valid_agent_ids
            ))
            topics.append(
                TopicSpec(
                    id=topic_id,
                    title=str(raw_t.get("title") or f"话题 {idx}")[:140],
                    focus=str(raw_t.get("focus") or goal).strip() or goal,
                    participant_agent_ids=participant_ids,
                )
            )

        if not milestones and not topics:
            fallback = self._fallback_plan(goal, existing_agents)
            fallback.topics = self._topics_from_milestones(fallback.milestones, max_topics)
            return fallback, dynamic_roles
        if not topics:
            topics = self._topics_from_milestones(milestones, max_topics)

        plan = ExecutionPlan(
            goal=goal,
            rationale=str(parsed.get("rationale") or "按里程碑拆解与交叉验证闭环推进"),
            milestones=milestones,
            topics=topics,
            revision=1,
            updated_at=utc_now_iso(),
        )
        return plan, dynamic_roles

    async def replan_on_stall(
        self,
        *,
        plan: ExecutionPlan,
        stalled_milestone: MilestoneSpec,
        blocking_issues: list[str],
        all_agents: list[AgentProfile],
        skills: list[SkillInfo],
        approved_external_tools: list[str] | None = None,
    ) -> tuple[MilestoneSpec, AgentProfile | None, str]:
        """Adaptively redesign a stalled milestone and optionally spawn a specialist troubleshooter role."""
        valid_skill_ids = {s.id for s in skills}
        valid_tools = set(ALL_BUILTIN_TOOL_NAMES) | set(approved_external_tools or [])
        existing_ids = {a.id for a in all_agents}

        sys_prompt = (
            "你是多 Agent 系统的危机排障规划师。当前某个里程碑连续多次未能通过交叉验证。\n"
            "请分析阻塞原因，给出调整后的里程碑目标，并可选择动态生成一位新的专项排障/审计角色来打破僵局。\n"
            "严格只输出 JSON。"
        )
        user_prompt = (
            f"## 阻塞里程碑\nID: {stalled_milestone.id}\n标题: {stalled_milestone.title}\n"
            f"原目标: {stalled_milestone.objective}\n"
            f"## 连续未通过的阻塞问题\n" + "\n".join(f"- {b}" for b in blocking_issues) + "\n\n"
            f"## 现有角色 ID\n{', '.join(sorted(existing_ids))}\n\n"
            "请返回 JSON：\n"
            "```json\n"
            "{\n"
            '  "action_summary": "一句话说明如何破局",\n'
            '  "revised_objective": "调整后更聚焦、可落地的阶段目标",\n'
            '  "new_role": null 或 完整角色对象(含 id, name, stance, system_prompt, permission_mode, skills, tools)\n'
            "}\n"
            "```"
        )

        new_role: AgentProfile | None = None
        action_summary = "已细化里程碑要求并增派专项排障视角"
        try:
            raw = await self._llm_caller(sys_prompt, user_prompt)
            parsed = _extract_json_payload(raw) or {}
            if parsed.get("revised_objective"):
                stalled_milestone.objective = str(parsed["revised_objective"])
            if parsed.get("action_summary"):
                action_summary = str(parsed["action_summary"])
            raw_new = parsed.get("new_role")
            if isinstance(raw_new, dict):
                candidate = _sanitize_role(
                    raw_new,
                    valid_skill_ids=valid_skill_ids,
                    valid_tool_names=valid_tools,
                )
                if candidate and candidate.id not in existing_ids:
                    new_role = candidate
        except Exception:
            pass

        if new_role is not None:
            if new_role.stance == "verifier":
                if new_role.id not in stalled_milestone.verifier_agent_ids:
                    stalled_milestone.verifier_agent_ids.append(new_role.id)
            else:
                if new_role.id not in stalled_milestone.assigned_agent_ids:
                    stalled_milestone.assigned_agent_ids.append(new_role.id)

        plan.revision += 1
        plan.updated_at = utc_now_iso()
        return stalled_milestone, new_role, action_summary

    async def design_single_role(
        self,
        *,
        description: str,
        existing_ids: set[str],
        skills: list[SkillInfo],
        approved_external_tools: list[str] | None = None,
    ) -> AgentProfile:
        """Synthesize one custom role on demand (used by REPL `/add-role`)."""
        valid_skill_ids = {s.id for s in skills}
        valid_tools = set(ALL_BUILTIN_TOOL_NAMES) | set(approved_external_tools or [])
        skills_summary = ", ".join(s.id for s in skills[:30])

        sys_prompt = "你负责根据用户一句话描述设计一个多 Agent 角色配置，严格只输出单个 JSON 对象。"
        user_prompt = (
            f"用户需求：{description}\n"
            f"可用公共技能：{skills_summary}\n"
            f"不可重复的已有 ID：{', '.join(sorted(existing_ids))}\n"
            '输出字段：id, name, title, stance(proposer/builder/researcher/verifier/moderator/custom), '
            'avatar, color, description, system_prompt, permission_mode(readonly/workspace_rw/shell_exec), model_tier, skills, tools'
        )
        try:
            raw = await self._llm_caller(sys_prompt, user_prompt)
            parsed = _extract_json_payload(raw)
            if parsed:
                role = _sanitize_role(parsed, valid_skill_ids=valid_skill_ids, valid_tool_names=valid_tools)
                if role and role.id not in existing_ids:
                    return role
        except Exception:
            pass

        slug = re.sub(r"[^a-z0-9_]", "_", f"specialist_{len(existing_ids) + 1}")
        return AgentProfile(
            id=slug,
            name=description[:24],
            title="Dynamic Specialist",
            stance="custom",
            avatar="🧩",
            color="#14b8a6",
            description=description[:200],
            system_prompt=f"你是专项协作专家，核心职责：{description}。请优先基于实证与共享黑板协作。",
            permission_mode="workspace_rw",
            tools=[
                "workspace_list",
                "workspace_read",
                "workspace_write",
                "shared_board_list",
                "shared_board_read",
                "shared_board_write",
                "kb_search",
                "kb_read",
                "read_skill",
            ],
        )

    @staticmethod
    def _topics_from_milestones(
        milestones: list[MilestoneSpec], max_topics: int
    ) -> list[TopicSpec]:
        return [
            TopicSpec(
                id=f"t_{milestone.id}"[:64],
                title=milestone.title,
                focus=milestone.objective,
                participant_agent_ids=list(dict.fromkeys(
                    [*milestone.assigned_agent_ids, *milestone.verifier_agent_ids]
                )),
            )
            for milestone in milestones[:max_topics]
        ]

    @staticmethod
    def _fallback_plan(goal: str, existing_agents: list[AgentProfile]) -> ExecutionPlan:
        ids = {a.id for a in existing_agents}
        m1_exec = [a for a in ("architect", "researcher") if a in ids] or [existing_agents[0].id]
        m1_ver = ["critic"] if "critic" in ids else [existing_agents[-1].id]
        m2_exec = ["engineer"] if "engineer" in ids else m1_exec
        m2_ver = [a for a in ("verifier", "critic") if a in ids] or m1_ver
        return ExecutionPlan(
            goal=goal,
            rationale="默认两阶段闭环：架构调研与方案评审 → 实现执行与实证复核",
            milestones=[
                MilestoneSpec(
                    id="m1_design",
                    title="方案设计与资料调研",
                    objective=f"调研相关知识库与上下文，针对目标「{goal}」输出结构化设计方案与验收细节。",
                    acceptance_criteria=["方案完整覆盖核心目标与风险边界", "设计草稿已发布至共享黑板"],
                    assigned_agent_ids=m1_exec,
                    verifier_agent_ids=m1_ver,
                    expected_deliverables=["design_plan.md"],
                ),
                MilestoneSpec(
                    id="m2_implement",
                    title="落地实现与实证验证",
                    objective=f"基于已通过的设计方案完成具体实现、脚本/报告产物，并经独立沙箱复现验证。",
                    acceptance_criteria=["关键交付产物已发布至共享区", "独立复核员实证验证通过 (PASS)"],
                    assigned_agent_ids=m2_exec,
                    verifier_agent_ids=m2_ver,
                    expected_deliverables=["final_deliverable.md"],
                ),
            ],
        )
