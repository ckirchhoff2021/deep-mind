"""Diagnostic Critic: analyzes train/val failures without leaking holdout cases."""

from __future__ import annotations

import json
import re

from rsi_cli.core.models import Genome, Hypothesis, Lesson
from rsi_cli.llm.providers import LLMProvider

CRITIC_SYSTEM_PROMPT = (
    "You are DIAGNOSTIC_CRITIC inside a Recursive Self-Improvement system. "
    "Inspect the parent implementation, its train/validation evaluation metrics, "
    "failing or suboptimal cases, and recent episodic lessons. "
    "Return strictly valid JSON with keys: "
    "'root_causes' (list[str]), 'action_plan' (str), 'expected_gain' (str), 'risk_level' (low|medium|high)."
)


class DiagnosticCritic:
    """Produces structured improvement hypotheses from evaluation traces and episodic memory."""

    def __init__(self, provider: LLMProvider) -> None:
        self.provider = provider

    def analyze(
        self,
        parent: Genome,
        strategy: str,
        lessons: list[Lesson],
    ) -> Hypothesis:
        ev = parent.eval_summary
        # Strictly exclude holdout cases from diagnostic traces to prevent holdout leakage
        visible_failures = [
            {
                "case_id": c.case_id,
                "split": c.split,
                "score": c.score,
                "latency_ms": c.latency_ms,
                "error": c.error,
                "details": c.details,
            }
            for c in (ev.failed_cases if ev else [])
            if c.split != "holdout"
        ][:8]

        lessons_text = "\n".join(
            f"- [gen {ls.generation} | {ls.strategy} | {ls.outcome} | Δ={ls.delta_fitness:+.4f}] {ls.summary}"
            for ls in lessons[:6]
        ) or "None yet."

        user_prompt = (
            f"Selected mutation strategy: {strategy}\n"
            f"Parent genome: {parent.genome_id} (gen {parent.generation})\n"
            f"Metrics: train={ev.train_score if ev else 0:.4f}, val={ev.val_score if ev else 0:.4f}, "
            f"avg_latency_ms={ev.avg_latency_ms if ev else 0:.2f}, complexity={ev.ast_complexity if ev else 0}\n"
            f"Top visible suboptimal/failed train & val cases:\n{json.dumps(visible_failures, indent=2)}\n\n"
            f"Recent episodic lessons:\n{lessons_text}\n\n"
            f"Parent code:\n```python\n{parent.code}\n```"
        )

        raw = self.provider.complete(CRITIC_SYSTEM_PROMPT, user_prompt, temperature=0.2)
        parsed = self._parse_json(raw)
        return Hypothesis(
            parent_id=parent.genome_id,
            root_causes=parsed.get("root_causes") or ["Suboptimal score or latency on validation cases."],
            proposed_strategy=strategy,
            action_plan=parsed.get("action_plan") or f"Apply {strategy} to improve generalization.",
            expected_gain=parsed.get("expected_gain") or "Improved validation score and/or runtime efficiency.",
            risk_level=parsed.get("risk_level", "low"),
        )

    @staticmethod
    def _parse_json(raw: str) -> dict:
        match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
        if not match:
            return {}
        try:
            data = json.loads(match.group(0))
            return data if isinstance(data, dict) else {}
        except json.JSONDecodeError:
            return {}
