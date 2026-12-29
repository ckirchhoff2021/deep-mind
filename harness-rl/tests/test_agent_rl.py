from __future__ import annotations

import json
from pathlib import Path

import faiss
import numpy as np

from agent_rl.config import HarnessConfig, RetrievalConfig, RewardConfig
from agent_rl.env.hotpot_env import HotpotSearchEnv
from agent_rl.env.retriever import MiniWikiRetriever
from agent_rl.env.tool_parser import parse_assistant_output
from agent_rl.harness.evolver import MultiTurnHarnessEvolver
from agent_rl.reward.hotpot_verifier import HotpotVerifier, exact_match_score, f1_score
from agent_rl.trainer.masked_grpo import compute_group_advantages, extract_active_positions
from agent_rl.types import AgentTrajectory, HotpotExample, TurnTrace


def test_parse_qwen35_xml_tool_call():
    raw = (
        "Let me look up Arthur's Magazine first.\n\n"
        "<tool_call>\n"
        "<function=search_wiki>\n"
        "<parameter=query>\n"
        "Arthur's Magazine\n"
        "</parameter>\n"
        "</function>\n"
        "</tool_call>"
    )
    parsed = parse_assistant_output(raw)
    assert parsed.kind == "tool_call"
    assert parsed.tool_name == "search_wiki"
    assert parsed.tool_query == "Arthur's Magazine"
    assert parsed.tool_calls == [("search_wiki", "Arthur's Magazine")]


def test_parse_multi_tool_calls_single_turn():
    raw = (
        "<tool_call>\n<function=search_wiki>\n<parameter=query>\nEntity A\n</parameter>\n</function>\n</tool_call>\n"
        "<tool_call>\n<function=search_wiki>\n<parameter=query>\nEntity B\n</parameter>\n</function>\n</tool_call>"
    )
    parsed = parse_assistant_output(raw)
    assert parsed.kind == "tool_call"
    assert parsed.tool_calls == [("search_wiki", "Entity A"), ("search_wiki", "Entity B")]


def test_parse_answer_and_strip_think():
    raw = "<think>\nChecking dates: 1844 vs 1989.\n</think>\nTherefore the answer is <answer>Arthur's Magazine</answer>."
    parsed = parse_assistant_output(raw)
    assert parsed.kind == "answer"
    assert parsed.has_answer_tag is True
    assert parsed.answer_text == "Arthur's Magazine"


def test_parse_malformed_tool_call():
    raw = "<tool_call>\n<function=search_wiki>\n<parameter=wrong>foo</parameter>\n</function>\n</tool_call>"
    parsed = parse_assistant_output(raw)
    assert parsed.kind == "malformed"
    assert parsed.malformed_reason == "missing_query_parameter"


def test_extract_active_positions_multi_turn_alignment():
    # Prompt(3) + Asst1(2) + Tool1(3) + Asst2(2)
    tokens = [10, 11, 12, 20, 21, 30, 31, 32, 40, 41]
    loss_mask = [0, 0, 0, 1, 1, 0, 0, 0, 1, 1]
    old_lps = [0.0, 0.0, 0.0, -0.5, -0.6, 0.0, 0.0, 0.0, -0.2, -0.3]

    inputs, active_pos, active_targets, active_old_lps = extract_active_positions(
        tokens, loss_mask, old_lps
    )
    assert inputs == tokens[:-1]
    # Position 2 predicts token[3]=20; pos 3 predicts token[4]=21; pos 7 predicts token[8]=40; pos 8 predicts token[9]=41
    assert active_pos == [2, 3, 7, 8]
    assert active_targets == [20, 21, 40, 41]
    assert active_old_lps == [-0.5, -0.6, -0.2, -0.3]


def test_hotpot_verifier_and_error_attribution():
    ex = HotpotExample(
        task_id="q1",
        question="Which magazine was started first Arthur's Magazine or First for Women?",
        answer="Arthur's Magazine",
        supporting_titles=["Arthur's Magazine", "First for Women"],
        q_type="comparison",
        level="medium",
        split="dev",
    )
    verifier = HotpotVerifier(RewardConfig())

    # Full evidence + exact answer + clean tags
    res_good = verifier.evaluate(
        example=ex,
        final_answer="Arthur's Magazine",
        has_answer_tag=True,
        retrieved_titles=["Arthur's Magazine", "First for Women"],
        turns=[TurnTrace(turn_idx=1, assistant_text="ok", tool_name="search_wiki", tool_query="Arthur's Magazine")],
    )
    assert res_good.em == 1.0
    assert res_good.f1 == 1.0
    assert res_good.evidence_recall == 1.0
    assert res_good.passed is True
    assert res_good.failure_tags == []
    assert abs(res_good.total - (1.0 + 0.25 + 0.10)) < 1e-4

    # Full evidence but wrong answer => reasoning_error_with_evidence
    res_reas = verifier.evaluate(
        example=ex,
        final_answer="First for Women",
        has_answer_tag=True,
        retrieved_titles=["Arthur's Magazine", "First for Women"],
        turns=[],
    )
    assert "reasoning_error_with_evidence" in res_reas.failure_tags
    assert res_reas.full_evidence is True
    assert res_reas.passed is False

    # Partial evidence + duplicate query
    res_part = verifier.evaluate(
        example=ex,
        final_answer="unknown",
        has_answer_tag=False,
        retrieved_titles=["Arthur's Magazine"],
        turns=[TurnTrace(turn_idx=2, assistant_text="dup", duplicate_query=True)],
    )
    assert "retrieval_miss_partial" in res_part.failure_tags
    assert "duplicate_query" in res_part.failure_tags
    assert "no_answer_tag" in res_part.failure_tags

    # Official yes/no strict rule
    assert exact_match_score("Yes.", "yes") == 1.0
    assert f1_score("yes indeed", "yes") == 0.0


def test_retriever_and_env_with_mock_faiss(tmp_path: Path):
    corpus = [
        {"doc_id": 0, "title": "Arthur's Magazine", "text": "Arthur's Magazine was published from 1844 to 1846."},
        {"doc_id": 1, "title": "First for Women", "text": "First for Women is a woman's magazine started in 1989."},
        {"doc_id": 2, "title": "Noise Doc", "text": "Unrelated article about astronomy and stars."},
    ]
    with open(tmp_path / "corpus.jsonl", "w", encoding="utf-8") as f:
        for d in corpus:
            f.write(json.dumps(d) + "\n")

    vecs = np.array(
        [
            [1.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0],
        ],
        dtype=np.float32,
    )
    index = faiss.IndexFlatIP(4)
    index.add(vecs)
    faiss.write_index(index, str(tmp_path / "faiss.index"))

    call_count = {"n": 0}

    def fake_encoder(q: str) -> np.ndarray:
        call_count["n"] += 1
        ql = q.lower()
        if "arthur" in ql:
            return np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float32)
        if "women" in ql:
            return np.array([0.0, 1.0, 0.0, 0.0], dtype=np.float32)
        return np.array([0.0, 0.0, 1.0, 0.0], dtype=np.float32)

    cfg = RetrievalConfig(index_dir=str(tmp_path), embedding_dim=4, top_k=2, faiss_threads=1)
    retriever = MiniWikiRetriever(cfg, query_encoder=fake_encoder)

    hits1 = retriever.search("Arthur's Magazine")
    assert hits1[0].title == "Arthur's Magazine"
    # Second identical search hits LRU cache (no extra encoder call)
    hits2 = retriever.search("Arthur's Magazine")
    assert call_count["n"] == 1
    assert hits2[0].title == "Arthur's Magazine"

    env = HotpotSearchEnv(retriever, max_tool_calls=2)
    ex = HotpotExample("q1", "?", "Arthur's Magazine", ["Arthur's Magazine"], "bridge", "easy", "train")
    env.reset(ex)
    _, titles1, dup1 = env.step_search("search_wiki", "Arthur's Magazine")
    _, titles2, dup2 = env.step_search("search_wiki", "arthur's   magazine")
    assert dup1 is False
    assert dup2 is True
    assert "Arthur's Magazine" in titles1 and "Arthur's Magazine" in titles2


def test_harness_evolver_and_group_advantages():
    assert compute_group_advantages([0.5, 0.5, 0.5, 0.5]) == [0.0, 0.0, 0.0, 0.0]
    advs = compute_group_advantages([0.0, 1.0, 0.0, 1.0])
    assert advs[1] > 0 and advs[0] < 0 and abs(sum(advs)) < 1e-6

    ex = HotpotExample("t1", "Q?", "A", ["T1"], "bridge", "hard", "train")
    evolver = MultiTurnHarnessEvolver([ex], HarnessConfig(zero_group_trigger=1, full_group_decay=1))
    verifier = HotpotVerifier(RewardConfig())

    fail_r = verifier.evaluate(ex, "wrong", False, [], [], hit_max_turns_without_answer=True)
    fail_traj = AgentTrajectory("t1", "Q?", "bridge", "hard", [1, 2], [0, 1], [0.0, -0.1], [], [], "wrong", fail_r)
    evolver.update("t1", [fail_traj, fail_traj])
    assert evolver.stats["t1"].guidance_level == 1
    prompt_with_hint, used = evolver.build_user_prompt(ex)
    assert used is True and "Search Strategy Hint" in prompt_with_hint

    pass_r = verifier.evaluate(ex, "A", True, ["T1"], [])
    pass_traj = AgentTrajectory("t1", "Q?", "bridge", "hard", [1, 2], [0, 1], [0.0, -0.1], [], ["T1"], "A", pass_r)
    evolver.update("t1", [pass_traj, pass_traj])
    assert evolver.stats["t1"].guidance_level == 0
