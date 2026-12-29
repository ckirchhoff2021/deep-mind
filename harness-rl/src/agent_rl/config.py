from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

import yaml

DEFAULT_BASE_MODEL = "/Users/chenxiang/Downloads/Git/research-cli/checkpoints/Qwen3.5-4B-OptiQ-4bit"
DEFAULT_EMBED_MODEL = "/Users/chenxiang/Downloads/Git/research-cli/checkpoints/Qwen3-Embedding-0.6B-bf16"
DEFAULT_HOTPOT_RAW_DIR = "/Users/chenxiang/Downloads/Git/research-cli/checkpoints/datas/HotpotQA/raw"


@dataclass
class ModelConfig:
    model_path: str = DEFAULT_BASE_MODEL
    init_adapter_path: Optional[str] = None
    enable_thinking: bool = False
    lora_rank: int = 8
    lora_scale: float = 16.0
    lora_dropout: float = 0.0
    lora_num_layers: int = 8
    lora_keys: Optional[List[str]] = None
    use_dora: bool = False
    grad_checkpoint: bool = True


@dataclass
class RetrievalConfig:
    index_dir: str = "data/hotpot_mini_wiki"
    embedding_model_path: str = DEFAULT_EMBED_MODEL
    embedding_dim: int = 512
    top_k: int = 3
    max_doc_words: int = 160
    title_match_boost: float = 0.20
    faiss_threads: int = 2
    query_cache_size: int = 4096


@dataclass
class AgentLoopConfig:
    max_turns: int = 4
    max_tool_calls: int = 3
    max_tokens_per_turn: int = 160
    max_trajectory_tokens: int = 2048
    temperature: float = 0.8
    top_p: float = 0.95
    min_p: float = 0.05


@dataclass
class RewardConfig:
    em_weight: float = 0.5
    f1_weight: float = 0.5
    enable_evidence_reward: bool = True
    evidence_weight: float = 0.25
    format_bonus: float = 0.10
    format_penalty: float = 0.20
    duplicate_query_penalty: float = 0.05
    max_duplicate_penalty: float = 0.10
    pass_f1_threshold: float = 0.6


@dataclass
class GRPOConfig:
    total_steps: int = 60
    batch_size: int = 2
    group_size: int = 4
    learning_rate: float = 1e-5
    weight_decay: float = 0.01
    kl_coef: float = 0.04
    clip_eps: float = 0.2
    max_grad_norm: float = 1.0
    normalize_adv_by_std: bool = True
    advantage_eps: float = 1e-6
    save_every: int = 20
    eval_every: int = 20
    eval_limit: int = 50
    seed: int = 42
    # Low-concurrency & macOS anti-freeze safeguards
    mlx_cache_limit_mb: int = 2048
    cooldown_sec_between_rollouts: float = 0.05
    cooldown_sec_between_steps: float = 0.25


@dataclass
class HarnessConfig:
    enable_adaptive_sampling: bool = True
    enable_rollout_guidance: bool = True
    enable_dynamic_rubric: bool = True
    exploration_floor: float = 0.15
    target_pass_rate: float = 0.5
    zero_group_trigger: int = 1
    full_group_decay: int = 2
    ema_alpha: float = 0.3
    failure_penalty_boost: float = 0.12


@dataclass
class ExperimentConfig:
    experiment_name: str = "hotpot_agent_rl"
    train_path: str = "data/hotpot_mini_wiki/train.jsonl"
    dev_path: str = "data/hotpot_mini_wiki/dev.jsonl"
    output_dir: str = "runs/hotpot_agent_rl"
    model: ModelConfig = field(default_factory=ModelConfig)
    retrieval: RetrievalConfig = field(default_factory=RetrievalConfig)
    agent: AgentLoopConfig = field(default_factory=AgentLoopConfig)
    reward: RewardConfig = field(default_factory=RewardConfig)
    grpo: GRPOConfig = field(default_factory=GRPOConfig)
    harness: HarnessConfig = field(default_factory=HarnessConfig)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, raw: Dict[str, Any]) -> "ExperimentConfig":
        return cls(
            experiment_name=raw.get("experiment_name", "hotpot_agent_rl"),
            train_path=raw.get("train_path", "data/hotpot_mini_wiki/train.jsonl"),
            dev_path=raw.get("dev_path", "data/hotpot_mini_wiki/dev.jsonl"),
            output_dir=raw.get("output_dir", "runs/hotpot_agent_rl"),
            model=ModelConfig(**raw.get("model", {})),
            retrieval=RetrievalConfig(**raw.get("retrieval", {})),
            agent=AgentLoopConfig(**raw.get("agent", {})),
            reward=RewardConfig(**raw.get("reward", {})),
            grpo=GRPOConfig(**raw.get("grpo", {})),
            harness=HarnessConfig(**raw.get("harness", {})),
        )

    @classmethod
    def from_yaml(cls, path: str | Path) -> "ExperimentConfig":
        with open(path, "r", encoding="utf-8") as f:
            data = yaml.safe_load(f) or {}
        return cls.from_dict(data)

    def save_yaml(self, path: str | Path) -> None:
        out = Path(path)
        out.parent.mkdir(parents=True, exist_ok=True)
        with open(out, "w", encoding="utf-8") as f:
            yaml.safe_dump(self.to_dict(), f, sort_keys=False, allow_unicode=True)
