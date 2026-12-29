from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class HotpotExample:
    """One HotpotQA question with verifiable answer and supporting document titles."""

    task_id: str
    question: str
    answer: str
    supporting_titles: List[str]
    q_type: str  # "bridge" | "comparison"
    level: str   # "easy" | "medium" | "hard"
    split: str   # "train" | "dev"
    gold_context_titles: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "HotpotExample":
        return cls(
            task_id=str(data["task_id"]),
            question=str(data["question"]),
            answer=str(data["answer"]),
            supporting_titles=list(data.get("supporting_titles", [])),
            q_type=str(data.get("q_type", "bridge")),
            level=str(data.get("level", "medium")),
            split=str(data.get("split", "train")),
            gold_context_titles=list(data.get("gold_context_titles", [])),
        )


@dataclass
class SearchHit:
    """Single retrieved Wikipedia passage."""

    doc_id: int
    title: str
    text: str
    score: float


@dataclass
class TurnTrace:
    """One assistant -> (optional tool) interaction turn."""

    turn_idx: int
    assistant_text: str
    tool_name: Optional[str] = None
    tool_query: Optional[str] = None
    retrieved_titles: List[str] = field(default_factory=list)
    tool_response_text: Optional[str] = None
    malformed_tool_call: bool = False
    duplicate_query: bool = False
    assistant_tokens_count: int = 0


@dataclass
class RewardBreakdown:
    """Offline verifiable reward breakdown for a multi-turn HotpotQA episode."""

    total: float
    passed: bool
    em: float
    f1: float
    evidence_recall: float
    full_evidence: bool
    format_reward: float
    efficiency_penalty: float
    extracted_answer: str
    components: Dict[str, float] = field(default_factory=dict)
    failure_tags: List[str] = field(default_factory=list)
    feedback: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class AgentTrajectory:
    """Complete multi-turn trajectory with exact token-level loss mask and rollout logprobs."""

    task_id: str
    question: str
    q_type: str
    level: str
    tokens: List[int]
    loss_mask: List[int]        # 1 for assistant-generated tokens, 0 for prompt & tool outputs
    old_logprobs: List[float]   # aligned with tokens (valid where loss_mask == 1, 0.0 elsewhere)
    turns: List[TurnTrace]
    retrieved_titles: List[str]
    final_answer: str
    reward: RewardBreakdown
    advantage: float = 0.0
    guidance_used: bool = False
    truncated: bool = False

    @property
    def assistant_token_count(self) -> int:
        return sum(self.loss_mask)

    @property
    def num_tool_calls(self) -> int:
        return sum(1 for t in self.turns if t.tool_name is not None)


@dataclass
class TaskStats:
    """Online per-task statistics tracked by the multi-turn Co-Evolving Harness."""

    task_id: str
    q_type: str
    level: str
    attempts: int = 0
    passes: int = 0
    ema_reward: float = 0.5
    ema_f1: float = 0.0
    consecutive_zero_groups: int = 0
    consecutive_full_groups: int = 0
    guidance_level: int = 0  # 0=off, 1=strategy hint, 2=strategy + recent failure diagnosis
    recent_failures: List[str] = field(default_factory=list)

    @property
    def pass_rate(self) -> float:
        if self.attempts == 0:
            return 0.5
        return self.passes / self.attempts

    def to_dict(self) -> Dict[str, Any]:
        return {
            "task_id": self.task_id,
            "q_type": self.q_type,
            "level": self.level,
            "attempts": self.attempts,
            "passes": self.passes,
            "pass_rate": round(self.pass_rate, 4),
            "ema_reward": round(self.ema_reward, 4),
            "ema_f1": round(self.ema_f1, 4),
            "consecutive_zero_groups": self.consecutive_zero_groups,
            "consecutive_full_groups": self.consecutive_full_groups,
            "guidance_level": self.guidance_level,
            "recent_failures": self.recent_failures[-5:],
        }


@dataclass
class StepMetrics:
    """Per-step training metrics logged to metrics.jsonl."""

    step: int
    loss: float
    pg_loss: float
    kl_loss: float
    mean_reward: float
    std_reward: float
    mean_em: float
    mean_f1: float
    mean_evidence_recall: float
    mean_tool_calls: float
    mean_assistant_tokens: float
    mean_total_tokens: float
    skipped_update: bool
    active_guidance_tasks: int
    peak_memory_gb: float
    step_time_sec: float
    task_ids: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "step": self.step,
            "loss": round(self.loss, 6),
            "pg_loss": round(self.pg_loss, 6),
            "kl_loss": round(self.kl_loss, 6),
            "mean_reward": round(self.mean_reward, 4),
            "std_reward": round(self.std_reward, 4),
            "mean_em": round(self.mean_em, 4),
            "mean_f1": round(self.mean_f1, 4),
            "mean_evidence_recall": round(self.mean_evidence_recall, 4),
            "mean_tool_calls": round(self.mean_tool_calls, 2),
            "mean_assistant_tokens": round(self.mean_assistant_tokens, 1),
            "mean_total_tokens": round(self.mean_total_tokens, 1),
            "skipped_update": self.skipped_update,
            "active_guidance_tasks": self.active_guidance_tasks,
            "peak_memory_gb": round(self.peak_memory_gb, 2),
            "step_time_sec": round(self.step_time_sec, 2),
            "task_ids": self.task_ids,
        }
