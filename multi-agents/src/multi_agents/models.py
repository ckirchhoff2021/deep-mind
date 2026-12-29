"""Core Pydantic data models for the Multi-Agent Collaboration System."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, Field

RuntimeKind = Literal["native_openai", "deepagents"]
RuntimeStrategy = Literal["native_openai", "deepagents", "hybrid"]
AgentRuntimeChoice = Literal["inherit", "native_openai", "deepagents"]
PermissionMode = Literal["readonly", "workspace_rw", "shell_exec"]
CollaborationMode = Literal[
    "propose_verify",
    "roundtable_debate",
    "free_chat",
    "deepagents_supervisor",
    "autonomous_plan",
    "topic_discussion",
]
MilestoneStatus = Literal["pending", "in_progress", "completed", "blocked"]
SessionStatus = Literal[
    "idle",
    "running",
    "paused",
    "completed",
    "stopped",
    "failed",
]
VerdictKind = Literal["PASS", "NEEDS_REVISION", "DISPUTE"]
AgentStance = Literal["proposer", "builder", "researcher", "verifier", "moderator", "custom"]
ExternalSourceKind = Literal["local", "git"]
ToolApprovalStatus = Literal["pending_approval", "approved", "disabled"]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid4().hex[:10]}"


class AgentProfile(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=80)
    title: str = ""
    stance: AgentStance = "custom"
    avatar: str = "🤖"
    color: str = "#6366f1"
    description: str = ""
    system_prompt: str = Field(..., min_length=1)
    runtime: AgentRuntimeChoice = "inherit"
    model_tier: str = "brain"
    model_override: str | None = None
    base_url_override: str | None = None
    temperature: float = Field(default=0.35, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, gt=0)
    permission_mode: PermissionMode = "workspace_rw"
    python_executable: str | None = None
    shell_timeout: int = Field(default=45, ge=5, le=600)
    skills: list[str] = Field(default_factory=list)
    tools: list[str] = Field(default_factory=list)
    knowledge_bases: list[str] = Field(default_factory=list)
    is_builtin: bool = False
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class TeamPreset(BaseModel):
    id: str
    name: str
    description: str = ""
    mode: CollaborationMode = "propose_verify"
    default_runtime: RuntimeKind = "native_openai"
    max_rounds: int = 6
    agent_ids: list[str] = Field(default_factory=list)


class ToolTrace(BaseModel):
    id: str = Field(default_factory=lambda: new_id("tool"))
    session_id: str
    message_id: str | None = None
    agent_id: str
    runtime: str
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    output: str = ""
    success: bool = True
    duration_ms: int = 0
    created_at: str = Field(default_factory=utc_now_iso)


class VerificationRecord(BaseModel):
    id: str = Field(default_factory=lambda: new_id("ver"))
    session_id: str
    round_num: int
    verifier_id: str
    verifier_name: str
    target_agent: str = "all"
    verdict: VerdictKind
    confidence: float = Field(default=0.75, ge=0.0, le=1.0)
    summary: str
    evidence: list[str] = Field(default_factory=list)
    issues: list[str] = Field(default_factory=list)
    message_id: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)


class SessionMessage(BaseModel):
    id: str = Field(default_factory=lambda: new_id("msg"))
    session_id: str
    round_num: int = 0
    phase: str = "discussion"
    sender_type: Literal["human", "agent", "system"] = "agent"
    sender_id: str
    sender_name: str
    sender_avatar: str = "💬"
    sender_color: str = "#64748b"
    runtime_used: str | None = None
    model_used: str | None = None
    content: str
    mentions: list[str] = Field(default_factory=list)
    tool_traces: list[ToolTrace] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: str = Field(default_factory=utc_now_iso)


class MilestoneSpec(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=160)
    objective: str = Field(..., min_length=1)
    acceptance_criteria: list[str] = Field(default_factory=list)
    assigned_agent_ids: list[str] = Field(default_factory=list)
    verifier_agent_ids: list[str] = Field(default_factory=list)
    expected_deliverables: list[str] = Field(default_factory=list)
    status: MilestoneStatus = "pending"
    attempts: int = 0
    stall_count: int = 0
    summary: str = ""


class TopicSpec(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=160)
    focus: str = Field(..., min_length=1)
    participant_agent_ids: list[str] = Field(default_factory=list)
    status: MilestoneStatus = "pending"
    summary: str = ""


class ExecutionPlan(BaseModel):
    goal: str
    rationale: str = ""
    milestones: list[MilestoneSpec] = Field(default_factory=list)
    topics: list[TopicSpec] = Field(default_factory=list)
    revision: int = 1
    updated_at: str = Field(default_factory=utc_now_iso)


class ConclusionActionItem(BaseModel):
    id: str = Field(default_factory=lambda: new_id("action"))
    title: str
    owner_agent_id: str = ""
    owner_name: str = ""
    basis: str = ""
    status: MilestoneStatus = "pending"


class ConclusionEvidence(BaseModel):
    text: str
    source: str = ""
    reference_id: str | None = None


class ConclusionArtifact(BaseModel):
    kind: Literal["artifact", "note"] = "artifact"
    name: str
    author: str = ""
    updated_at: str = ""
    size: int = 0


class DiscussionConclusion(BaseModel):
    overview: str = ""
    consensus: list[str] = Field(default_factory=list)
    disagreements: list[str] = Field(default_factory=list)
    action_items: list[ConclusionActionItem] = Field(default_factory=list)
    evidence: list[ConclusionEvidence] = Field(default_factory=list)
    artifacts: list[ConclusionArtifact] = Field(default_factory=list)
    generated_at: str = Field(default_factory=utc_now_iso)


class KnowledgeBaseRecord(BaseModel):
    id: str = Field(default_factory=lambda: new_id("kb"))
    name: str
    location: str
    description: str = ""
    enabled: bool = True
    is_builtin: bool = False
    doc_count: int = 0
    last_indexed_at: str | None = None
    last_error: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)


class KnowledgeDocSummary(BaseModel):
    kb_id: str
    kb_name: str
    rel_path: str
    title: str
    format: str
    size: int
    headings: list[str] = Field(default_factory=list)


class CreateKnowledgeBaseRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    location: str = Field(..., min_length=1)
    description: str = ""
    enabled: bool = True


class SessionRecord(BaseModel):
    id: str = Field(default_factory=lambda: new_id("sess"))
    title: str
    goal: str
    mode: CollaborationMode = "propose_verify"
    default_runtime: RuntimeKind = "native_openai"
    runtime_strategy: RuntimeStrategy = "native_openai"
    status: SessionStatus = "idle"
    agent_ids: list[str] = Field(default_factory=list)
    agent_runtime_overrides: dict[str, RuntimeKind] = Field(default_factory=dict)
    max_rounds: int = Field(default=6, ge=0, le=500)
    max_tool_steps: int = Field(default=8, ge=1, le=40)
    current_round: int = 0
    consensus_reached: bool = False
    final_summary: str = ""
    conclusion: DiscussionConclusion | None = None
    error_message: str | None = None
    workdir: str | None = None
    output_dir: str | None = None
    apply_verified: bool = False
    plan: ExecutionPlan | None = None
    dynamic_roles: list[AgentProfile] = Field(default_factory=list)
    deliverables: list[str] = Field(default_factory=list)
    created_at: str = Field(default_factory=utc_now_iso)
    updated_at: str = Field(default_factory=utc_now_iso)


class SessionDetail(BaseModel):
    session: SessionRecord
    messages: list[SessionMessage] = Field(default_factory=list)
    verifications: list[VerificationRecord] = Field(default_factory=list)
    board_files: list[dict[str, Any]] = Field(default_factory=list)
    sandboxes: list[dict[str, Any]] = Field(default_factory=list)


class ExternalSource(BaseModel):
    id: str = Field(default_factory=lambda: new_id("src"))
    name: str
    kind: ExternalSourceKind = "local"
    location: str  # Local path or Git URL
    branch: str | None = None
    enabled: bool = True
    is_builtin: bool = False
    local_checkout_path: str | None = None
    last_synced_at: str | None = None
    last_error: str | None = None
    created_at: str = Field(default_factory=utc_now_iso)


class SkillFilePreview(BaseModel):
    rel_path: str
    size: int
    is_text: bool = True


class SkillInfo(BaseModel):
    id: str
    name: str
    description: str = ""
    category: str = "general"
    category_label: str = "通用技能"
    tags: list[str] = Field(default_factory=list)
    source_id: str
    source_name: str
    source_kind: str
    skill_dir: str
    skill_md_path: str
    editable: bool = False
    files: list[SkillFilePreview] = Field(default_factory=list)
    content_preview: str = ""


class ExternalToolRecord(BaseModel):
    id: str
    name: str
    description: str = ""
    source_id: str
    source_name: str
    file_path: str
    function_name: str
    parameters_schema: dict[str, Any] = Field(default_factory=dict)
    source_code: str = ""
    status: ToolApprovalStatus = "pending_approval"
    approved_at: str | None = None
    updated_at: str = Field(default_factory=utc_now_iso)


class CreateSessionRequest(BaseModel):
    title: str | None = None
    goal: str = Field(..., min_length=1)
    mode: CollaborationMode = "propose_verify"
    default_runtime: RuntimeKind = "native_openai"
    runtime_strategy: RuntimeStrategy | None = None
    agent_ids: list[str] = Field(default_factory=list)
    agent_runtime_overrides: dict[str, RuntimeKind] = Field(default_factory=dict)
    max_rounds: int = Field(default=6, ge=1, le=30)
    max_tool_steps: int = Field(default=8, ge=1, le=30)
    plan: ExecutionPlan | None = None
    dynamic_roles: list[AgentProfile] = Field(default_factory=list)
    save_dynamic_roles: bool = True
    auto_start: bool = True


class PlannerPreviewRequest(BaseModel):
    goal: str = Field(..., min_length=1)
    mode: Literal["autonomous_plan", "topic_discussion"] = "autonomous_plan"
    agent_ids: list[str] = Field(default_factory=list)
    max_milestones: int = Field(default=5, ge=1, le=8)
    max_topics: int = Field(default=4, ge=1, le=6)


class HumanInterjectRequest(BaseModel):
    content: str = Field(..., min_length=1)
    target_agent_ids: list[str] = Field(default_factory=list)
    resume_discussion: bool = True
    additional_rounds: int = Field(default=2, ge=1, le=10)


class CreateSkillRequest(BaseModel):
    slug: str = Field(..., min_length=1, max_length=80)
    name: str = Field(..., min_length=1, max_length=100)
    description: str = ""
    category: str = "custom"
    tags: list[str] = Field(default_factory=list)
    body: str = Field(..., min_length=1)


class UpdateSkillRequest(BaseModel):
    content: str = Field(..., min_length=1)


class CreateExternalSourceRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    kind: ExternalSourceKind = "local"
    location: str = Field(..., min_length=1)
    branch: str | None = None
    enabled: bool = True
