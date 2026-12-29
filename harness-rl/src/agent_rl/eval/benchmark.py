from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..config import ExperimentConfig
from ..data import load_examples_jsonl
from ..env import HotpotSearchEnv, MiniWikiRetriever, parse_assistant_output
from ..reward import HotpotVerifier
from ..trainer.agent_rollout import (
    build_initial_prompt_tokens,
    generate_turn_tokens,
    run_agent_episode,
)
from ..trainer.mlx_agent_trainer import _clear_mlx_cache, summarize_trajectories
from ..types import AgentTrajectory, HotpotExample, TurnTrace

DIRECT_QA_SYSTEM = (
    "You are a concise factual QA assistant. Answer the question directly using your knowledge. "
    "Wrap ONLY the short final answer inside <answer>...</answer> tags."
)

RAG_QA_SYSTEM = (
    "You are a concise factual QA assistant. Use the provided Wikipedia passages to answer the question. "
    "Wrap ONLY the short final answer inside <answer>...</answer> tags."
)


def _run_direct_or_rag(
    model,
    tokenizer,
    verifier: HotpotVerifier,
    example: HotpotExample,
    retriever: Optional[MiniWikiRetriever],
    enable_thinking: bool,
    max_tokens: int,
    rag_top_k: int = 5,
) -> AgentTrajectory:
    retrieved_titles: List[str] = []
    if retriever is not None:
        hits = retriever.search(example.question, top_k=rag_top_k)
        retrieved_titles = [h.title for h in hits]
        ctx_str = retriever.format_hits(hits)
        sys_prompt = RAG_QA_SYSTEM
        user_prompt = f"Wikipedia Passages:\n{ctx_str}\n\nQuestion: {example.question}"
    else:
        sys_prompt = DIRECT_QA_SYSTEM
        user_prompt = f"Question: {example.question}"

    _, prompt_tokens = build_initial_prompt_tokens(
        tokenizer,
        user_prompt=user_prompt,
        system_prompt=sys_prompt,
        include_tools=False,
        enable_thinking=enable_thinking,
    )
    text, gen_tokens, gen_lps = generate_turn_tokens(
        model=model,
        tokenizer=tokenizer,
        context_tokens=prompt_tokens,
        max_tokens=max_tokens,
        temperature=0.0,
        top_p=1.0,
        min_p=0.0,
    )
    parsed = parse_assistant_output(text)
    ans = parsed.answer_text or ""
    turn = TurnTrace(
        turn_idx=1,
        assistant_text=text,
        tool_name="one_shot_rag" if retriever is not None else None,
        tool_query=example.question if retriever is not None else None,
        retrieved_titles=retrieved_titles,
        assistant_tokens_count=len(gen_tokens),
    )
    reward = verifier.evaluate(
        example=example,
        final_answer=ans,
        has_answer_tag=parsed.has_answer_tag,
        retrieved_titles=retrieved_titles,
        turns=[turn],
        hit_max_turns_without_answer=False,
    )
    return AgentTrajectory(
        task_id=example.task_id,
        question=example.question,
        q_type=example.q_type,
        level=example.level,
        tokens=prompt_tokens + gen_tokens,
        loss_mask=[0] * len(prompt_tokens) + [1] * len(gen_tokens),
        old_logprobs=[0.0] * len(prompt_tokens) + gen_lps,
        turns=[turn],
        retrieved_titles=retrieved_titles,
        final_answer=ans,
        reward=reward,
    )


def evaluate_mode(
    cfg: ExperimentConfig,
    mode: str = "agent",
    adapter_path: Optional[str] = None,
    limit: int = 50,
    out_path: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """
    Evaluate one mode strictly sequentially on held-out dev set:
      - "b0_direct": Base model direct QA (no retrieval)
      - "b1_rag":    Base model 1-shot Top-5 FAISS RAG
      - "agent":     Multi-turn Search Agent (base B2 or trained RL LoRA adapter)
    """
    import mlx.core as mx
    from mlx_lm import load

    set_cache_limit = getattr(mx, "set_cache_limit", None)
    if callable(set_cache_limit) and cfg.grpo.mlx_cache_limit_mb > 0:
        set_cache_limit(cfg.grpo.mlx_cache_limit_mb * 1024 * 1024)

    examples = load_examples_jsonl(cfg.dev_path, limit=limit)
    verifier = HotpotVerifier(cfg.reward)
    retriever = None if mode == "b0_direct" else MiniWikiRetriever(cfg.retrieval)
    env = HotpotSearchEnv(retriever, max_tool_calls=cfg.agent.max_tool_calls) if retriever is not None else None

    print(
        f"[eval] Loading model={cfg.model.model_path} adapter={adapter_path or 'NONE'} "
        f"mode={mode} n={len(examples)}",
        flush=True,
    )
    model, tokenizer = load(cfg.model.model_path, adapter_path=adapter_path)
    model.eval()

    t0 = time.perf_counter()
    trajs: List[AgentTrajectory] = []

    for idx, ex in enumerate(examples, start=1):
        if mode == "b0_direct":
            tr = _run_direct_or_rag(
                model, tokenizer, verifier, ex, retriever=None,
                enable_thinking=cfg.model.enable_thinking,
                max_tokens=cfg.agent.max_tokens_per_turn,
            )
        elif mode == "b1_rag":
            tr = _run_direct_or_rag(
                model, tokenizer, verifier, ex, retriever=retriever,
                enable_thinking=cfg.model.enable_thinking,
                max_tokens=cfg.agent.max_tokens_per_turn,
                rag_top_k=5,
            )
        elif mode == "agent":
            tr = run_agent_episode(
                model=model,
                tokenizer=tokenizer,
                env=env,
                verifier=verifier,
                example=ex,
                user_prompt=f"Question: {ex.question}",
                cfg=cfg.agent,
                enable_thinking=cfg.model.enable_thinking,
                guidance_used=False,
                rubric_weights=None,
                greedy=True,
            )
        else:
            raise ValueError(f"Unknown eval mode: {mode}. Use b0_direct | b1_rag | agent.")

        trajs.append(tr)
        _clear_mlx_cache()
        time.sleep(0.05)

        if idx % 5 == 0 or idx == len(examples):
            cur = summarize_trajectories(trajs)
            print(
                f"[eval:{mode}] {idx}/{len(examples)} | EM={cur['em']:.3f} F1={cur['f1']:.3f} "
                f"EvRec={cur['evidence_recall']:.3f} calls={cur['avg_tool_calls']:.2f} "
                f"elapsed={time.perf_counter() - t0:.1f}s",
                flush=True,
            )

    summary = summarize_trajectories(trajs)
    summary["mode"] = mode
    summary["adapter_path"] = adapter_path
    summary["elapsed_sec"] = round(time.perf_counter() - t0, 2)

    if out_path is not None:
        out_file = Path(out_path)
        out_file.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "summary": summary,
            "details": [
                {
                    "task_id": tr.task_id,
                    "q_type": tr.q_type,
                    "question": tr.question,
                    "gold_answer": next(e.answer for e in examples if e.task_id == tr.task_id),
                    "pred_answer": tr.final_answer,
                    "em": tr.reward.em,
                    "f1": tr.reward.f1,
                    "evidence_recall": tr.reward.evidence_recall,
                    "retrieved_titles": tr.retrieved_titles,
                    "num_tool_calls": tr.num_tool_calls,
                    "failure_tags": tr.reward.failure_tags,
                    "turns": [
                        {
                            "turn": t.turn_idx,
                            "tool_query": t.tool_query,
                            "assistant_text": t.assistant_text[:400],
                        }
                        for t in tr.turns
                    ],
                }
                for tr in trajs
            ],
        }
        with open(out_file, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
        print(f"[eval] Saved detailed results -> {out_file}", flush=True)

    return summary
