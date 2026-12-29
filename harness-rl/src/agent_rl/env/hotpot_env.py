from __future__ import annotations

import re
from typing import Any, Dict, List, Set, Tuple

from ..types import HotpotExample
from .retriever import MiniWikiRetriever

SEARCH_TOOL_SCHEMA: Dict[str, Any] = {
    "type": "function",
    "function": {
        "name": "search_wiki",
        "description": (
            "Search the local Wikipedia knowledge base for factual passages. "
            "Use short, focused entity or fact queries (1-6 words). "
            "For multi-hop questions, search step-by-step using entities discovered in earlier results."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Concise Wikipedia search query (entity name or key fact).",
                }
            },
            "required": ["query"],
        },
    },
}

AGENT_SYSTEM_PROMPT = (
    "You are a multi-hop research agent answering factual questions using the `search_wiki` tool.\n"
    "Rules:\n"
    "1. For multi-hop questions, decompose the question and search step-by-step (at most 3 searches). "
    "Use concise entity-focused queries, NOT the full sentence.\n"
    "2. Do NOT repeat the exact same search query.\n"
    "3. Once you have enough evidence from tool results, stop calling tools and give ONLY a concise "
    "final answer wrapped in <answer>...</answer> tags (e.g., <answer>yes</answer> or <answer>Arthur's Magazine</answer>).\n"
    "4. Keep your reasoning brief (1-2 short sentences) before a tool call or final answer."
)


def _norm_query(q: str) -> str:
    return re.sub(r"\s+", " ", q.strip().lower())


class HotpotSearchEnv:
    """Stateful single-episode interactive search environment over local Mini-Wiki."""

    def __init__(self, retriever: MiniWikiRetriever, max_tool_calls: int = 3):
        self.retriever = retriever
        self.max_tool_calls = max_tool_calls
        self.example: HotpotExample | None = None
        self.tool_calls_used: int = 0
        self.seen_queries: Set[str] = set()
        self.retrieved_titles: List[str] = []
        self._retrieved_title_set: Set[str] = set()

    def reset(self, example: HotpotExample) -> None:
        self.example = example
        self.tool_calls_used = 0
        self.seen_queries = set()
        self.retrieved_titles = []
        self._retrieved_title_set = set()

    def step_search(self, tool_name: str, query: str) -> Tuple[str, List[str], bool]:
        """
        Execute a search tool call.
        Returns: (formatted_tool_response, hit_titles, is_duplicate_query).
        """
        if tool_name != "search_wiki":
            return (
                f"Error: Unknown tool '{tool_name}'. Available tool is `search_wiki(query)`.",
                [],
                False,
            )

        if self.tool_calls_used >= self.max_tool_calls:
            return (
                "Search budget reached. Do NOT call any more tools. "
                "Provide your final concise answer now inside <answer>...</answer>.",
                [],
                False,
            )

        self.tool_calls_used += 1
        norm_q = _norm_query(query)
        is_dup = norm_q in self.seen_queries
        self.seen_queries.add(norm_q)

        hits = self.retriever.search(query)
        titles = [h.title for h in hits]
        for t in titles:
            if t not in self._retrieved_title_set:
                self._retrieved_title_set.add(t)
                self.retrieved_titles.append(t)

        obs = self.retriever.format_hits(hits)
        if is_dup:
            obs = "[Warning: Duplicate query already searched earlier. Try a different entity query or answer now.]\n\n" + obs
        if self.tool_calls_used >= self.max_tool_calls:
            obs += "\n\n[Note: This was your final search. Next turn, output your concise answer inside <answer>...</answer>.]"

        return obs, titles, is_dup
