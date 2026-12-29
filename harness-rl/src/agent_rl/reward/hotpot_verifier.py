from __future__ import annotations

import re
import string
from collections import Counter
from typing import Dict, List, Optional

from ..config import RewardConfig
from ..types import HotpotExample, RewardBreakdown, TurnTrace


def normalize_answer(s: str) -> str:
    """Official HotpotQA / SQuAD answer normalization."""

    def remove_articles(text: str) -> str:
        return re.sub(r"\b(a|an|the)\b", " ", text)

    def white_space_fix(text: str) -> str:
        return " ".join(text.split())

    def remove_punc(text: str) -> str:
        exclude = set(string.punctuation)
        return "".join(ch for ch in text if ch not in exclude)

    def lower(text: str) -> str:
        return text.lower()

    return white_space_fix(remove_articles(remove_punc(lower(s or ""))))


def exact_match_score(prediction: str, ground_truth: str) -> float:
    return float(normalize_answer(prediction) == normalize_answer(ground_truth))


def f1_score(prediction: str, ground_truth: str) -> float:
    norm_pred = normalize_answer(prediction)
    norm_gt = normalize_answer(ground_truth)

    # Official HotpotQA rule: yes/no/noanswer require exact match
    if norm_pred in ("yes", "no", "noanswer") and norm_pred != norm_gt:
        return 0.0
    if norm_gt in ("yes", "no", "noanswer") and norm_pred != norm_gt:
        return 0.0

    pred_tokens = norm_pred.split()
    gt_tokens = norm_gt.split()
    if not pred_tokens or not gt_tokens:
        return float(pred_tokens == gt_tokens)

    common = Counter(pred_tokens) & Counter(gt_tokens)
    num_same = sum(common.values())
    if num_same == 0:
        return 0.0

    precision = num_same / len(pred_tokens)
    recall = num_same / len(gt_tokens)
    return (2.0 * precision * recall) / (precision + recall)


def _norm_title(title: str) -> str:
    return re.sub(r"\s+", " ", (title or "").strip().lower())


class HotpotVerifier:
    """Offline verifiable multi-component reward engine for multi-hop HotpotQA Agent-RL."""

    def __init__(self, cfg: RewardConfig):
        self.cfg = cfg

    def evaluate(
        self,
        example: HotpotExample,
        final_answer: str,
        has_answer_tag: bool,
        retrieved_titles: List[str],
        turns: List[TurnTrace],
        hit_max_turns_without_answer: bool = False,
        rubric_weights: Optional[Dict[str, float]] = None,
    ) -> RewardBreakdown:
        em = exact_match_score(final_answer, example.answer)
        f1 = f1_score(final_answer, example.answer)
        ans_reward = self.cfg.em_weight * em + self.cfg.f1_weight * f1

        # Evidence recall over gold supporting_facts titles
        gold_titles = [_norm_title(t) for t in example.supporting_titles if t]
        seen_titles = {_norm_title(t) for t in retrieved_titles if t}
        if gold_titles:
            hits = sum(1 for t in gold_titles if t in seen_titles)
            ev_recall = hits / len(gold_titles)
        else:
            ev_recall = 1.0
        full_evidence = ev_recall >= 0.999

        ev_reward = (
            self.cfg.evidence_weight * ev_recall
            if self.cfg.enable_evidence_reward
            else 0.0
        )

        # Format & tool discipline signals
        failure_tags: List[str] = []
        malformed_count = sum(1 for t in turns if t.malformed_tool_call)
        duplicate_count = sum(1 for t in turns if t.duplicate_query)

        format_reward = 0.0
        if has_answer_tag and not hit_max_turns_without_answer and malformed_count == 0:
            format_reward += self.cfg.format_bonus
        else:
            if not has_answer_tag:
                failure_tags.append("no_answer_tag")
                format_reward -= 0.5 * self.cfg.format_penalty
            if malformed_count > 0:
                failure_tags.append("malformed_tool_call")
                format_reward -= 0.5 * self.cfg.format_penalty
            if hit_max_turns_without_answer:
                failure_tags.append("max_turns_exceeded")
                format_reward -= self.cfg.format_penalty

        format_reward = max(-self.cfg.format_penalty, format_reward)

        efficiency_penalty = 0.0
        if duplicate_count > 0:
            failure_tags.append("duplicate_query")
            efficiency_penalty = -min(
                self.cfg.max_duplicate_penalty,
                duplicate_count * self.cfg.duplicate_query_penalty,
            )

        # Diagnostic retrieval vs reasoning error tags
        passed = (em >= 1.0) or (f1 >= self.cfg.pass_f1_threshold)
        if not full_evidence:
            if ev_recall <= 0.0:
                failure_tags.append("retrieval_miss_all")
            else:
                failure_tags.append("retrieval_miss_partial")
        elif not passed:
            failure_tags.append("reasoning_error_with_evidence")

        # Optional Co-Evolving dynamic rubric penalty boost
        dynamic_penalty = 0.0
        if rubric_weights:
            for tag in failure_tags:
                if tag in rubric_weights:
                    dynamic_penalty -= float(rubric_weights[tag])

        total = ans_reward + ev_reward + format_reward + efficiency_penalty + dynamic_penalty

        # Concise diagnostic feedback for HarnessEvolver
        fb_parts: List[str] = []
        if "retrieval_miss_all" in failure_tags:
            fb_parts.append("Search missed key Wikipedia entities; try shorter entity-only queries.")
        elif "retrieval_miss_partial" in failure_tags:
            fb_parts.append("Only 1 of 2 supporting pages was retrieved; do a hop-2 search for the bridge/second entity.")
        if "reasoning_error_with_evidence" in failure_tags:
            fb_parts.append("All supporting pages were retrieved, but the final answer was inaccurate; verify facts carefully.")
        if "duplicate_query" in failure_tags:
            fb_parts.append("Avoid repeating identical search queries.")
        if "no_answer_tag" in failure_tags or "max_turns_exceeded" in failure_tags:
            fb_parts.append("Always conclude within the turn limit using <answer>concise answer</answer>.")

        return RewardBreakdown(
            total=round(total, 4),
            passed=passed,
            em=round(em, 4),
            f1=round(f1, 4),
            evidence_recall=round(ev_recall, 4),
            full_evidence=full_evidence,
            format_reward=round(format_reward, 4),
            efficiency_penalty=round(efficiency_penalty, 4),
            extracted_answer=final_answer,
            components={
                "answer_reward": round(ans_reward, 4),
                "evidence_reward": round(ev_reward, 4),
                "format_reward": round(format_reward, 4),
                "efficiency_penalty": round(efficiency_penalty, 4),
                "dynamic_penalty": round(dynamic_penalty, 4),
            },
            failure_tags=failure_tags,
            feedback=" ".join(fb_parts),
        )
