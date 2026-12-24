"""Mutation & Synthesis Engine: generates improved candidate genomes."""

from __future__ import annotations

import re

from rsi_cli.core.models import Genome, Hypothesis, Lesson, StrategyStats
from rsi_cli.llm.providers import LLMProvider, extract_python_code

MUTATOR_SYSTEM_PROMPT = (
    "You are CODE_MUTATOR inside a Recursive Self-Improvement framework. "
    "Generate a complete, self-contained, improved Python module implementing the required entry function. "
    "Rules:\n"
    "1. Do NOT use forbidden imports (os, subprocess, socket, urllib, requests, shutil, ctypes, multiprocessing).\n"
    "2. Do NOT use eval, exec, compile, open, or dunder introspection.\n"
    "3. Do NOT hardcode test cases; write general, clean, fast Python.\n"
    "4. Start your reply with 'SUMMARY: <one-line description of the change>' followed by a ```python ... ``` block."
)


class CodeMutator:
    """Synthesizes child genomes from parent(s), diagnostic hypotheses, and meta-hints."""

    def __init__(self, provider: LLMProvider, entry_function: str = "solve") -> None:
        self.provider = provider
        self.entry_function = entry_function

    def mutate(
        self,
        parent: Genome,
        generation: int,
        hypothesis: Hypothesis,
        strategy: StrategyStats,
        lessons: list[Lesson],
        second_parent: Genome | None = None,
    ) -> Genome:
        lessons_block = "\n".join(
            f"- [{ls.outcome} | Δ={ls.delta_fitness:+.4f}] {ls.summary}" for ls in lessons[:5]
        ) or "None."

        crossover_section = ""
        if second_parent is not None:
            crossover_section = (
                f"\nSecondary parent ({second_parent.genome_id}, "
                f"val={second_parent.eval_summary.val_score if second_parent.eval_summary else 0:.4f}):\n"
                f"```python\n{second_parent.code}\n```\n"
            )

        user_prompt = (
            f"Required entry function: `def {self.entry_function}(...)`\n"
            f"Strategy: {strategy.name}\n"
            f"Meta-Optimizer Guidance: {strategy.prompt_hint}\n"
            f"Diagnostic Root Causes: {'; '.join(hypothesis.root_causes)}\n"
            f"Action Plan: {hypothesis.action_plan}\n"
            f"Recent Episodic Lessons:\n{lessons_block}\n\n"
            f"Primary parent ({parent.genome_id}):\n"
            f"```python\n{parent.code}\n```\n"
            f"{crossover_section}\n"
            "Produce the improved complete Python module now."
        )

        raw = self.provider.complete(MUTATOR_SYSTEM_PROMPT, user_prompt)
        summary = self._extract_summary(raw, default=f"Applied {strategy.name}")
        code = extract_python_code(raw)
        metadata = {"hypothesis_plan": hypothesis.action_plan}
        if second_parent is not None:
            metadata["second_parent_id"] = second_parent.genome_id

        return Genome.create(
            code=code,
            generation=generation,
            parent_id=parent.genome_id,
            strategy=strategy.name,
            mutation_summary=summary,
            metadata=metadata,
        )

    @staticmethod
    def _extract_summary(text: str, default: str) -> str:
        match = re.search(r"SUMMARY:\s*(.+)", text)
        if match:
            return match.group(1).strip()[:200]
        return default
