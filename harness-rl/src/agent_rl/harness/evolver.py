from __future__ import annotations

import random
from collections import Counter
from typing import Dict, List, Tuple

from ..config import HarnessConfig
from ..types import AgentTrajectory, HotpotExample, TaskStats


class MultiTurnHarnessEvolver:
    """
    Co-Evolving Harness adapted for multi-turn HotpotQA Agent-RL:
      1. Adaptive Curriculum Sampling (p_t): prioritizes high-variance tasks near target_pass_rate.
      2. Failure-Aware Rollout Guidance (g_t): injects type-specific search hints after 0-pass collapse,
         and decays back to 0 once mastered. Never used during held-out evaluation.
      3. Dynamic Rubric Weights (c_t): boosts penalty on systematic failure modes.
    """

    def __init__(self, examples: List[HotpotExample], cfg: HarnessConfig, seed: int = 42):
        self.examples = list(examples)
        self.example_map: Dict[str, HotpotExample] = {e.task_id: e for e in self.examples}
        self.cfg = cfg
        self.rng = random.Random(seed)
        self.stats: Dict[str, TaskStats] = {
            e.task_id: TaskStats(task_id=e.task_id, q_type=e.q_type, level=e.level)
            for e in self.examples
        }
        self.failure_counts: Counter[str] = Counter()

    def sampling_weights(self) -> Dict[str, float]:
        weights: Dict[str, float] = {}
        for ex in self.examples:
            if not self.cfg.enable_adaptive_sampling:
                weights[ex.task_id] = 1.0
                continue
            st = self.stats[ex.task_id]
            if st.attempts == 0:
                # Slight optimism bonus so unseen tasks are explored early
                weights[ex.task_id] = 1.25
                continue
            p = st.pass_rate
            dist = abs(p - self.cfg.target_pass_rate)
            potential = max(0.0, 1.0 - 2.0 * dist)  # 1.0 at p=0.5, 0.0 at p=0 or 1
            unsolved_boost = 0.30 if (p < 0.2 and st.guidance_level > 0) else 0.0
            weights[ex.task_id] = self.cfg.exploration_floor + potential + unsolved_boost
        return weights

    def sample_batch(self, batch_size: int) -> List[HotpotExample]:
        if not self.examples:
            raise ValueError("Training example pool is empty.")
        k = min(batch_size, len(self.examples))
        weights_map = self.sampling_weights()
        pool = list(self.examples)
        selected: List[HotpotExample] = []
        for _ in range(k):
            w = [weights_map[e.task_id] for e in pool]
            chosen = self.rng.choices(pool, weights=w, k=1)[0]
            selected.append(chosen)
            pool.remove(chosen)
        return selected

    def build_user_prompt(self, example: HotpotExample) -> Tuple[str, bool]:
        """Return (user_prompt, guidance_used). Guidance only activates during training when level > 0."""
        base_prompt = f"Question: {example.question}"
        if not self.cfg.enable_rollout_guidance:
            return base_prompt, False

        st = self.stats.get(example.task_id)
        if st is None or st.guidance_level <= 0:
            return base_prompt, False

        hints: List[str] = []
        if example.q_type == "comparison":
            hints.append(
                "This is a comparison question: search for BOTH entities separately before comparing them."
            )
        else:
            hints.append(
                "This is a multi-hop bridge question: first search for the anchor entity, extract the bridge entity "
                "from the result, then run a second search for that bridge entity."
            )

        if st.guidance_level >= 2 and st.recent_failures:
            hints.append(f"Avoid your recent mistake: {st.recent_failures[-1]}")

        hint_block = "\n".join(f"- {h}" for h in hints)
        return f"{base_prompt}\n\n[Search Strategy Hint]\n{hint_block}", True

    def current_rubric_weights(self) -> Dict[str, float]:
        if not self.cfg.enable_dynamic_rubric or not self.failure_counts:
            return {}
        total = sum(self.failure_counts.values())
        if total == 0:
            return {}
        # Apply dynamic boosts to actionable behavioral failure tags
        actionable = {
            "no_answer_tag",
            "malformed_tool_call",
            "duplicate_query",
            "max_turns_exceeded",
        }
        boost = self.cfg.failure_penalty_boost
        out: Dict[str, float] = {}
        for tag, cnt in self.failure_counts.items():
            if tag in actionable:
                out[tag] = round(min(boost, boost * (cnt / total) * 2.5), 4)
        return out

    def update(self, task_id: str, group: List[AgentTrajectory]) -> None:
        if not group or task_id not in self.stats:
            return
        st = self.stats[task_id]
        n = len(group)
        n_pass = sum(1 for tr in group if tr.reward.passed)
        mean_r = sum(tr.reward.total for tr in group) / n
        mean_f1 = sum(tr.reward.f1 for tr in group) / n

        st.attempts += n
        st.passes += n_pass
        alpha = self.cfg.ema_alpha
        st.ema_reward = (1.0 - alpha) * st.ema_reward + alpha * mean_r
        st.ema_f1 = (1.0 - alpha) * st.ema_f1 + alpha * mean_f1

        for tr in group:
            for tag in tr.reward.failure_tags:
                self.failure_counts[tag] += 1
            if not tr.reward.passed and tr.reward.feedback:
                st.recent_failures.append(tr.reward.feedback[:140])
        st.recent_failures = st.recent_failures[-8:]

        if n_pass == 0:
            st.consecutive_zero_groups += 1
            st.consecutive_full_groups = 0
            if st.consecutive_zero_groups >= self.cfg.zero_group_trigger:
                st.guidance_level = min(2, st.guidance_level + 1)
        elif n_pass == n:
            st.consecutive_full_groups += 1
            st.consecutive_zero_groups = 0
            if st.consecutive_full_groups >= self.cfg.full_group_decay:
                st.guidance_level = max(0, st.guidance_level - 1)
                st.consecutive_full_groups = 0
        else:
            st.consecutive_zero_groups = 0
            st.consecutive_full_groups = 0

    def active_guidance_count(self) -> int:
        return sum(1 for st in self.stats.values() if st.guidance_level > 0)
