from __future__ import annotations

import json
import math
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..config import ExperimentConfig
from ..data import load_examples_jsonl
from ..env import HotpotSearchEnv, MiniWikiRetriever
from ..harness import MultiTurnHarnessEvolver
from ..reward import HotpotVerifier
from ..types import AgentTrajectory, HotpotExample, StepMetrics
from .agent_rollout import run_agent_episode
from .masked_grpo import (
    accumulate_grads,
    compute_group_advantages,
    disable_lora_scales,
    extract_active_positions,
    forward_frozen_prefix,
    masked_grpo_rollout_loss,
    masked_token_logprobs,
    suffix_masked_grpo_loss,
    suffix_masked_logprobs,
    supports_frozen_prefix_split,
)


def _clear_mlx_cache() -> None:
    try:
        import mlx.core as mx

        fn = getattr(mx, "clear_cache", None) or getattr(getattr(mx, "metal", None), "clear_cache", None)
        if callable(fn):
            fn()
    except Exception:
        pass


def _get_peak_memory_gb() -> float:
    try:
        import mlx.core as mx

        fn = getattr(mx, "get_peak_memory", None) or getattr(getattr(mx, "metal", None), "get_peak_memory", None)
        if callable(fn):
            return float(fn()) / (1024**3)
    except Exception:
        pass
    return 0.0


class MLXAgentRLTrainer:
    """
    Strictly sequential, low-concurrency Multi-Turn Agent-RL Trainer (Token-Masked GRPO)
    for Apple Silicon 32 GB Macs.
    """

    def __init__(self, cfg: ExperimentConfig):
        self.cfg = cfg
        self.run_dir = Path(cfg.output_dir)
        self.run_dir.mkdir(parents=True, exist_ok=True)
        self.cfg.save_yaml(self.run_dir / "config.yaml")

        self.train_examples = load_examples_jsonl(cfg.train_path)
        self.dev_examples = load_examples_jsonl(cfg.dev_path)
        self.verifier = HotpotVerifier(cfg.reward)
        self.evolver = MultiTurnHarnessEvolver(self.train_examples, cfg.harness, seed=cfg.grpo.seed)

        self.retriever: Optional[MiniWikiRetriever] = None
        self.env: Optional[HotpotSearchEnv] = None
        self.model = None
        self.tokenizer = None
        self.optimizer = None

    def setup(self) -> None:
        import mlx.core as mx
        import mlx.optimizers as optim
        from mlx_lm import load
        from mlx_lm.tuner.utils import (
            linear_to_lora_layers,
            load_adapters,
            print_trainable_parameters,
        )

        mx.random.seed(self.cfg.grpo.seed)
        set_cache_limit = getattr(mx, "set_cache_limit", None)
        if callable(set_cache_limit) and self.cfg.grpo.mlx_cache_limit_mb > 0:
            set_cache_limit(self.cfg.grpo.mlx_cache_limit_mb * 1024 * 1024)

        print(f"[agent_rl] Loading Mini-Wiki retriever from {self.cfg.retrieval.index_dir} ...", flush=True)
        self.retriever = MiniWikiRetriever(self.cfg.retrieval)
        self.env = HotpotSearchEnv(self.retriever, max_tool_calls=self.cfg.agent.max_tool_calls)

        print(f"[agent_rl] Loading base model from {self.cfg.model.model_path} ...", flush=True)
        model, tokenizer = load(self.cfg.model.model_path)
        model.freeze()

        if self.cfg.model.init_adapter_path:
            print(f"[agent_rl] Loading initial LoRA adapter from {self.cfg.model.init_adapter_path} ...", flush=True)
            load_adapters(model, self.cfg.model.init_adapter_path)
        else:
            lora_cfg: Dict[str, Any] = {
                "rank": self.cfg.model.lora_rank,
                "scale": self.cfg.model.lora_scale,
                "dropout": self.cfg.model.lora_dropout,
            }
            if self.cfg.model.lora_keys:
                lora_cfg["keys"] = self.cfg.model.lora_keys
            linear_to_lora_layers(
                model,
                num_layers=self.cfg.model.lora_num_layers,
                config=lora_cfg,
                use_dora=self.cfg.model.use_dora,
            )

        print_trainable_parameters(model)
        self.model = model
        self.tokenizer = tokenizer
        self.optimizer = optim.AdamW(
            learning_rate=self.cfg.grpo.learning_rate,
            weight_decay=self.cfg.grpo.weight_decay,
        )

    def save_adapter(self, tag: str = "latest") -> Path:
        import mlx.core as mx
        from mlx.utils import tree_flatten

        out_dir = self.run_dir / "adapters" / tag
        out_dir.mkdir(parents=True, exist_ok=True)

        adapter_weights = dict(tree_flatten(self.model.trainable_parameters()))
        mx.save_safetensors(str(out_dir / "adapters.safetensors"), adapter_weights)

        lora_params: Dict[str, Any] = {
            "rank": self.cfg.model.lora_rank,
            "scale": self.cfg.model.lora_scale,
            "dropout": self.cfg.model.lora_dropout,
        }
        if self.cfg.model.lora_keys:
            lora_params["keys"] = self.cfg.model.lora_keys

        adapter_config = {
            "fine_tune_type": "dora" if self.cfg.model.use_dora else "lora",
            "num_layers": self.cfg.model.lora_num_layers,
            "lora_parameters": lora_params,
        }
        with open(out_dir / "adapter_config.json", "w", encoding="utf-8") as f:
            json.dump(adapter_config, f, indent=2, ensure_ascii=False)
        return out_dir

    def _log_step(self, metrics: StepMetrics, trajectories: List[AgentTrajectory]) -> None:
        with open(self.run_dir / "metrics.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(metrics.to_dict(), ensure_ascii=False) + "\n")

        with open(self.run_dir / "trajectories.jsonl", "a", encoding="utf-8") as f:
            for tr in trajectories:
                record = {
                    "step": metrics.step,
                    "task_id": tr.task_id,
                    "q_type": tr.q_type,
                    "level": tr.level,
                    "question": tr.question,
                    "final_answer": tr.final_answer,
                    "retrieved_titles": tr.retrieved_titles,
                    "num_tool_calls": tr.num_tool_calls,
                    "assistant_tokens": tr.assistant_token_count,
                    "total_tokens": len(tr.tokens),
                    "guidance_used": tr.guidance_used,
                    "advantage": round(tr.advantage, 4),
                    "reward": tr.reward.to_dict(),
                    "turns": [
                        {
                            "turn": t.turn_idx,
                            "tool_query": t.tool_query,
                            "retrieved_titles": t.retrieved_titles,
                            "assistant_preview": t.assistant_text[:280],
                        }
                        for t in tr.turns
                    ],
                }
                f.write(json.dumps(record, ensure_ascii=False) + "\n")

        harness_state = {
            "step": metrics.step,
            "active_guidance_tasks": self.evolver.active_guidance_count(),
            "rubric_weights": self.evolver.current_rubric_weights(),
            "failure_counts": dict(self.evolver.failure_counts),
        }
        with open(self.run_dir / "harness_state.json", "w", encoding="utf-8") as f:
            json.dump(harness_state, f, indent=2, ensure_ascii=False)

    def _collect_group(self, example: HotpotExample) -> List[AgentTrajectory]:
        user_prompt, guidance_used = self.evolver.build_user_prompt(example)
        rubric_weights = self.evolver.current_rubric_weights()
        group: List[AgentTrajectory] = []

        for _ in range(self.cfg.grpo.group_size):
            traj = run_agent_episode(
                model=self.model,
                tokenizer=self.tokenizer,
                env=self.env,
                verifier=self.verifier,
                example=example,
                user_prompt=user_prompt,
                cfg=self.cfg.agent,
                enable_thinking=self.cfg.model.enable_thinking,
                guidance_used=guidance_used,
                rubric_weights=rubric_weights,
                greedy=False,
            )
            group.append(traj)
            _clear_mlx_cache()
            if self.cfg.grpo.cooldown_sec_between_rollouts > 0:
                time.sleep(self.cfg.grpo.cooldown_sec_between_rollouts)

        advantages = compute_group_advantages(
            [tr.reward.total for tr in group],
            normalize_by_std=self.cfg.grpo.normalize_adv_by_std,
            eps=self.cfg.grpo.advantage_eps,
        )
        for tr, adv in zip(group, advantages):
            tr.advantage = adv

        self.evolver.update(example.task_id, group)
        return group

    def train_step(self, step: int) -> StepMetrics:
        import mlx.core as mx
        import mlx.nn as nn
        import mlx.optimizers as optim

        t0 = time.perf_counter()
        batch_examples = self.evolver.sample_batch(self.cfg.grpo.batch_size)
        all_trajs: List[AgentTrajectory] = []

        # 1. Sequential multi-turn rollout phase
        self.model.eval()
        for ex in batch_examples:
            all_trajs.extend(self._collect_group(ex))

        n = max(len(all_trajs), 1)
        rewards = [tr.reward.total for tr in all_trajs]
        mean_r = sum(rewards) / n
        std_r = math.sqrt(sum((r - mean_r) ** 2 for r in rewards) / n)
        mean_em = sum(tr.reward.em for tr in all_trajs) / n
        mean_f1 = sum(tr.reward.f1 for tr in all_trajs) / n
        mean_ev = sum(tr.reward.evidence_recall for tr in all_trajs) / n
        mean_calls = sum(tr.num_tool_calls for tr in all_trajs) / n
        mean_asst_toks = sum(tr.assistant_token_count for tr in all_trajs) / n
        mean_tot_toks = sum(len(tr.tokens) for tr in all_trajs) / n

        trainable = [
            tr for tr in all_trajs if tr.assistant_token_count > 0 and abs(tr.advantage) > 1e-8
        ]

        if not trainable:
            metrics = StepMetrics(
                step=step,
                loss=0.0,
                pg_loss=0.0,
                kl_loss=0.0,
                mean_reward=mean_r,
                std_reward=std_r,
                mean_em=mean_em,
                mean_f1=mean_f1,
                mean_evidence_recall=mean_ev,
                mean_tool_calls=mean_calls,
                mean_assistant_tokens=mean_asst_toks,
                mean_total_tokens=mean_tot_toks,
                skipped_update=True,
                active_guidance_tasks=self.evolver.active_guidance_count(),
                peak_memory_gb=_get_peak_memory_gb(),
                step_time_sec=time.perf_counter() - t0,
                task_ids=[e.task_id for e in batch_examples],
            )
            self._log_step(metrics, all_trajs)
            return metrics

        # Prepare aligned inputs & active positions per trajectory
        prepared = []
        for tr in trainable:
            inputs_list, active_pos, active_targets, active_old_lps = extract_active_positions(
                tr.tokens, tr.loss_mask, tr.old_logprobs
            )
            if active_pos:
                prepared.append((tr, inputs_list, active_pos, active_targets, active_old_lps))

        if not prepared:
            metrics = StepMetrics(
                step=step,
                loss=0.0,
                pg_loss=0.0,
                kl_loss=0.0,
                mean_reward=mean_r,
                std_reward=std_r,
                mean_em=mean_em,
                mean_f1=mean_f1,
                mean_evidence_recall=mean_ev,
                mean_tool_calls=mean_calls,
                mean_assistant_tokens=mean_asst_toks,
                mean_total_tokens=mean_tot_toks,
                skipped_update=True,
                active_guidance_tasks=self.evolver.active_guidance_count(),
                peak_memory_gb=_get_peak_memory_gb(),
                step_time_sec=time.perf_counter() - t0,
                task_ids=[e.task_id for e in batch_examples],
            )
            self._log_step(metrics, all_trajs)
            return metrics

        # 2 & 3. Fast frozen-prefix shared hidden state + sequential micro-batch=1 gradient accumulation
        use_split = supports_frozen_prefix_split(self.model) and (
            0 < self.cfg.model.lora_num_layers < len(self.model.layers)
        )
        split_idx = len(self.model.layers) - self.cfg.model.lora_num_layers if use_split else 0

        acc_grads = None
        total_loss_val = 0.0
        total_pg_val = 0.0
        total_kl_val = 0.0
        inv_n = 1.0 / len(prepared)

        if use_split:
            loss_and_grad_fn = nn.value_and_grad(self.model, suffix_masked_grpo_loss)
            for tr, inputs_list, active_pos, active_targets, active_old_lps in prepared:
                # 2a. Compute frozen prefix hidden state ONCE in fast eval() Metal kernel mode
                self.model.eval()
                h_prefix, fa_mask, ssm_mask = forward_frozen_prefix(
                    self.model, inputs_list, split_idx
                )

                # 2b. Compute frozen reference logprobs over trainable suffix ONLY (LoRA scale = 0)
                with disable_lora_scales(self.model):
                    ref_lp = mx.stop_gradient(
                        suffix_masked_logprobs(
                            self.model,
                            h_prefix,
                            fa_mask,
                            ssm_mask,
                            split_idx,
                            active_pos,
                            active_targets,
                        )
                    )
                    mx.eval(ref_lp)

                # 3. Backprop ONLY through trainable suffix layers (prefix stays eval & frozen)
                for layer in self.model.layers[split_idx:]:
                    layer.train()
                old_lp = mx.array(active_old_lps, dtype=mx.float32)
                (loss, (pg_loss, kl_loss)), grads = loss_and_grad_fn(
                    self.model,
                    h_prefix,
                    fa_mask,
                    ssm_mask,
                    split_idx,
                    active_pos,
                    active_targets,
                    old_lp,
                    ref_lp,
                    tr.advantage,
                    self.cfg.grpo.clip_eps,
                    self.cfg.grpo.kl_coef,
                    self.cfg.model.grad_checkpoint,
                )
                mx.eval(loss, pg_loss, kl_loss, grads)
                acc_grads = accumulate_grads(acc_grads, grads, scale=inv_n)
                mx.eval(acc_grads)

                total_loss_val += float(loss.item()) * inv_n
                total_pg_val += float(pg_loss.item()) * inv_n
                total_kl_val += float(kl_loss.item()) * inv_n
                del h_prefix, fa_mask, ssm_mask, ref_lp, old_lp, grads
                _clear_mlx_cache()
        else:
            ref_lps_list = []
            with disable_lora_scales(self.model):
                for _, inputs_list, active_pos, active_targets, _ in prepared:
                    ref_lp = mx.stop_gradient(
                        masked_token_logprobs(self.model, inputs_list, active_pos, active_targets)
                    )
                    mx.eval(ref_lp)
                    ref_lps_list.append(ref_lp)
            _clear_mlx_cache()

            self.model.train()
            loss_and_grad_fn = nn.value_and_grad(self.model, masked_grpo_rollout_loss)
            for (tr, inputs_list, active_pos, active_targets, active_old_lps), ref_lp in zip(
                prepared, ref_lps_list
            ):
                old_lp = mx.array(active_old_lps, dtype=mx.float32)
                (loss, (pg_loss, kl_loss)), grads = loss_and_grad_fn(
                    self.model,
                    inputs_list,
                    active_pos,
                    active_targets,
                    old_lp,
                    ref_lp,
                    tr.advantage,
                    self.cfg.grpo.clip_eps,
                    self.cfg.grpo.kl_coef,
                )
                mx.eval(loss, pg_loss, kl_loss, grads)
                acc_grads = accumulate_grads(acc_grads, grads, scale=inv_n)
                mx.eval(acc_grads)

                total_loss_val += float(loss.item()) * inv_n
                total_pg_val += float(pg_loss.item()) * inv_n
                total_kl_val += float(kl_loss.item()) * inv_n
                _clear_mlx_cache()

        # 4. Clip gradients & AdamW step
        clipped_grads, _ = optim.clip_grad_norm(acc_grads, max_norm=self.cfg.grpo.max_grad_norm)
        self.optimizer.update(self.model, clipped_grads)
        mx.eval(self.model.parameters(), self.optimizer.state)
        _clear_mlx_cache()

        if self.cfg.grpo.cooldown_sec_between_steps > 0:
            time.sleep(self.cfg.grpo.cooldown_sec_between_steps)

        metrics = StepMetrics(
            step=step,
            loss=total_loss_val,
            pg_loss=total_pg_val,
            kl_loss=total_kl_val,
            mean_reward=mean_r,
            std_reward=std_r,
            mean_em=mean_em,
            mean_f1=mean_f1,
            mean_evidence_recall=mean_ev,
            mean_tool_calls=mean_calls,
            mean_assistant_tokens=mean_asst_toks,
            mean_total_tokens=mean_tot_toks,
            skipped_update=False,
            active_guidance_tasks=self.evolver.active_guidance_count(),
            peak_memory_gb=_get_peak_memory_gb(),
            step_time_sec=time.perf_counter() - t0,
            task_ids=[e.task_id for e in batch_examples],
        )
        self._log_step(metrics, all_trajs)
        return metrics

    def evaluate_dev(self, limit: Optional[int] = None) -> Dict[str, Any]:
        """Greedy (temp=0) held-out evaluation with zero guidance."""
        eval_list = self.dev_examples[: limit or self.cfg.grpo.eval_limit]
        self.model.eval()
        trajs: List[AgentTrajectory] = []
        for ex in eval_list:
            tr = run_agent_episode(
                model=self.model,
                tokenizer=self.tokenizer,
                env=self.env,
                verifier=self.verifier,
                example=ex,
                user_prompt=f"Question: {ex.question}",
                cfg=self.cfg.agent,
                enable_thinking=self.cfg.model.enable_thinking,
                guidance_used=False,
                rubric_weights=None,
                greedy=True,
            )
            trajs.append(tr)
            _clear_mlx_cache()

        return summarize_trajectories(trajs)

    def train(self) -> List[StepMetrics]:
        if self.model is None:
            self.setup()

        history: List[StepMetrics] = []
        print(
            f"[agent_rl] Starting {self.cfg.experiment_name}: steps={self.cfg.grpo.total_steps}, "
            f"batch_size={self.cfg.grpo.batch_size}, group_size={self.cfg.grpo.group_size}, "
            f"max_turns={self.cfg.agent.max_turns}, cache_limit={self.cfg.grpo.mlx_cache_limit_mb}MB",
            flush=True,
        )

        for step in range(1, self.cfg.grpo.total_steps + 1):
            m = self.train_step(step)
            history.append(m)
            status = "SKIP(zero-var)" if m.skipped_update else f"loss={m.loss:.4f} kl={m.kl_loss:.4f}"
            print(
                f"Step {step:03d}/{self.cfg.grpo.total_steps:03d} | "
                f"R={m.mean_reward:.3f}±{m.std_reward:.3f} | EM={m.mean_em:.2f} F1={m.mean_f1:.2f} "
                f"EvRec={m.mean_evidence_recall:.2f} | calls={m.mean_tool_calls:.1f} | "
                f"{status} | mem={m.peak_memory_gb:.1f}GB | {m.step_time_sec:.1f}s",
                flush=True,
            )

            if self.cfg.grpo.save_every > 0 and step % self.cfg.grpo.save_every == 0:
                saved = self.save_adapter(f"step_{step:04d}")
                self.save_adapter("latest")
                print(f"[agent_rl] Saved LoRA adapter -> {saved}", flush=True)

            if self.cfg.grpo.eval_every > 0 and step % self.cfg.grpo.eval_every == 0:
                eval_summary = self.evaluate_dev()
                with open(self.run_dir / f"eval_step_{step:04d}.json", "w", encoding="utf-8") as f:
                    json.dump(eval_summary, f, indent=2, ensure_ascii=False)
                print(f"[agent_rl] Dev Eval @ step {step}: {eval_summary}", flush=True)

        final_path = self.save_adapter("final")
        self.save_adapter("latest")
        print(f"[agent_rl] Training complete! Final adapter -> {final_path}", flush=True)
        return history


def summarize_trajectories(trajs: List[AgentTrajectory]) -> Dict[str, Any]:
    """Compute EM/F1/Evidence Recall + Bridge/Comparison + Retrieval vs Reasoning error taxonomy."""
    n = max(len(trajs), 1)
    by_type: Dict[str, List[AgentTrajectory]] = {}
    for tr in trajs:
        by_type.setdefault(tr.q_type, []).append(tr)

    retrieval_err = sum(1 for tr in trajs if not tr.reward.full_evidence and not tr.reward.passed)
    reasoning_err = sum(1 for tr in trajs if tr.reward.full_evidence and not tr.reward.passed)
    dup_rate = sum(1 for tr in trajs if any(t.duplicate_query for t in tr.turns)) / n

    summary: Dict[str, Any] = {
        "n": len(trajs),
        "em": round(sum(tr.reward.em for tr in trajs) / n, 4),
        "f1": round(sum(tr.reward.f1 for tr in trajs) / n, 4),
        "pass_rate": round(sum(1 for tr in trajs if tr.reward.passed) / n, 4),
        "evidence_recall": round(sum(tr.reward.evidence_recall for tr in trajs) / n, 4),
        "full_evidence_rate": round(sum(1 for tr in trajs if tr.reward.full_evidence) / n, 4),
        "avg_tool_calls": round(sum(tr.num_tool_calls for tr in trajs) / n, 2),
        "duplicate_query_rate": round(dup_rate, 4),
        "retrieval_error_rate": round(retrieval_err / n, 4),
        "reasoning_error_rate": round(reasoning_err / n, 4),
    }
    for q_type, items in by_type.items():
        k = max(len(items), 1)
        summary[f"{q_type}_em"] = round(sum(t.reward.em for t in items) / k, 4)
        summary[f"{q_type}_f1"] = round(sum(t.reward.f1 for t in items) / k, 4)
        summary[f"{q_type}_ev_recall"] = round(sum(t.reward.evidence_recall for t in items) / k, 4)
    return summary
