from __future__ import annotations

from typing import Dict, List, Optional, Tuple

from ..config import AgentLoopConfig
from ..env import (
    AGENT_SYSTEM_PROMPT,
    SEARCH_TOOL_SCHEMA,
    HotpotSearchEnv,
    parse_assistant_output,
)
from ..reward import HotpotVerifier
from ..types import AgentTrajectory, HotpotExample, TurnTrace


def _encode_no_special(tokenizer, text: str) -> List[int]:
    try:
        return list(tokenizer.encode(text, add_special_tokens=False))
    except TypeError:
        return list(tokenizer.encode(text))


def build_initial_prompt_tokens(
    tokenizer,
    user_prompt: str,
    system_prompt: str = AGENT_SYSTEM_PROMPT,
    include_tools: bool = True,
    enable_thinking: bool = False,
) -> Tuple[str, List[int]]:
    """Render initial system+tools+user prompt using Qwen3.5 chat_template.jinja."""
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]
    kwargs: Dict = {
        "tokenize": False,
        "add_generation_prompt": True,
        "enable_thinking": enable_thinking,
    }
    if include_tools:
        kwargs["tools"] = [SEARCH_TOOL_SCHEMA]

    try:
        prompt_text = tokenizer.apply_chat_template(messages, **kwargs)
    except TypeError:
        kwargs.pop("enable_thinking", None)
        try:
            prompt_text = tokenizer.apply_chat_template(messages, **kwargs)
        except TypeError:
            kwargs.pop("tools", None)
            prompt_text = tokenizer.apply_chat_template(messages, **kwargs)

    prompt_tokens = _encode_no_special(tokenizer, prompt_text)
    return prompt_text, prompt_tokens


def build_tool_response_suffix(
    tool_response_text: str,
    prev_ended_with_eos: bool,
    enable_thinking: bool = False,
) -> str:
    """
    Build exact Qwen3.5 chat-template continuation string for a tool response followed by
    the next assistant generation prompt.
    """
    prefix = "\n" if prev_ended_with_eos else "<|im_end|>\n"
    assistant_open = (
        "<|im_start|>assistant\n<think>\n"
        if enable_thinking
        else "<|im_start|>assistant\n<think>\n\n</think>\n\n"
    )
    return (
        f"{prefix}<|im_start|>user\n<tool_response>\n"
        f"{tool_response_text}\n</tool_response><|im_end|>\n"
        f"{assistant_open}"
    )


def generate_turn_tokens(
    model,
    tokenizer,
    context_tokens: List[int],
    max_tokens: int,
    temperature: float,
    top_p: float,
    min_p: float,
) -> Tuple[str, List[int], List[float]]:
    """
    Generate one assistant turn via mlx_lm.stream_generate and capture exact
    token IDs and per-token logprobs (zero retokenization drift).
    """
    import mlx.core as mx
    from mlx_lm.generate import stream_generate
    from mlx_lm.sample_utils import make_sampler

    sampler = make_sampler(temp=temperature, top_p=top_p, min_p=min_p)

    pieces: List[str] = []
    gen_tokens: List[int] = []
    gen_lps: List[float] = []

    for resp in stream_generate(
        model,
        tokenizer,
        prompt=context_tokens,
        max_tokens=max_tokens,
        sampler=sampler,
    ):
        pieces.append(resp.text)
        tok = int(resp.token)
        gen_tokens.append(tok)
        if resp.logprobs is not None:
            gen_lps.append(float(resp.logprobs[tok].item()))
        else:
            gen_lps.append(0.0)

    mx.eval()
    return "".join(pieces), gen_tokens, gen_lps


def _eos_token_ids(tokenizer) -> set[int]:
    ids: set[int] = set()
    eos = getattr(tokenizer, "eos_token_id", None)
    if isinstance(eos, int):
        ids.add(eos)
    elif isinstance(eos, (list, tuple, set)):
        ids.update(int(x) for x in eos)
    extra = getattr(tokenizer, "eos_token_ids", None)
    if isinstance(extra, (list, tuple, set)):
        ids.update(int(x) for x in extra)
    return ids


def run_agent_episode(
    model,
    tokenizer,
    env: HotpotSearchEnv,
    verifier: HotpotVerifier,
    example: HotpotExample,
    user_prompt: str,
    cfg: AgentLoopConfig,
    enable_thinking: bool = False,
    guidance_used: bool = False,
    rubric_weights: Optional[Dict[str, float]] = None,
    greedy: bool = False,
) -> AgentTrajectory:
    """
    Run one complete multi-turn Search-and-Reason episode, constructing exact
    (tokens, loss_mask, old_logprobs) aligned 1:1 with the model's generated tokens.
    """
    env.reset(example)
    _, init_tokens = build_initial_prompt_tokens(
        tokenizer,
        user_prompt=user_prompt,
        include_tools=True,
        enable_thinking=enable_thinking,
    )

    tokens: List[int] = list(init_tokens)
    loss_mask: List[int] = [0] * len(init_tokens)
    old_logprobs: List[float] = [0.0] * len(init_tokens)

    eos_ids = _eos_token_ids(tokenizer)
    turns: List[TurnTrace] = []
    final_answer = ""
    has_answer_tag = False
    hit_max_turns_without_answer = False
    truncated = False

    temp = 0.0 if greedy else cfg.temperature
    top_p = 1.0 if greedy else cfg.top_p
    min_p = 0.0 if greedy else cfg.min_p

    for turn_idx in range(1, cfg.max_turns + 1):
        remaining_budget = cfg.max_trajectory_tokens - len(tokens)
        if remaining_budget < 16:
            truncated = True
            hit_max_turns_without_answer = True
            break

        turn_max_toks = min(cfg.max_tokens_per_turn, remaining_budget)
        turn_text, gen_tokens, gen_lps = generate_turn_tokens(
            model=model,
            tokenizer=tokenizer,
            context_tokens=tokens,
            max_tokens=turn_max_toks,
            temperature=temp,
            top_p=top_p,
            min_p=min_p,
        )

        # Append assistant tokens with loss_mask = 1
        tokens.extend(gen_tokens)
        loss_mask.extend([1] * len(gen_tokens))
        old_logprobs.extend(gen_lps)

        parsed = parse_assistant_output(turn_text)
        prev_ended_eos = bool(gen_tokens) and (gen_tokens[-1] in eos_ids)

        if parsed.kind == "tool_call" and parsed.tool_calls:
            obs_blocks: List[str] = []
            turn_titles: List[str] = []
            turn_queries: List[str] = []
            any_dup = False
            for tc_name, tc_query in parsed.tool_calls:
                obs_i, hit_titles_i, is_dup_i = env.step_search(tc_name, tc_query)
                if len(parsed.tool_calls) > 1:
                    obs_blocks.append(f"### Search Results for '{tc_query}'\n{obs_i}")
                else:
                    obs_blocks.append(obs_i)
                turn_titles.extend(hit_titles_i)
                turn_queries.append(tc_query)
                any_dup = any_dup or is_dup_i

            obs_text = "\n\n".join(obs_blocks)
            turns.append(
                TurnTrace(
                    turn_idx=turn_idx,
                    assistant_text=turn_text,
                    tool_name=parsed.tool_calls[0][0],
                    tool_query=" | ".join(turn_queries),
                    retrieved_titles=turn_titles,
                    tool_response_text=obs_text,
                    malformed_tool_call=False,
                    duplicate_query=any_dup,
                    assistant_tokens_count=len(gen_tokens),
                )
            )
            if turn_idx == cfg.max_turns:
                hit_max_turns_without_answer = True
                break

            suffix_str = build_tool_response_suffix(
                obs_text,
                prev_ended_with_eos=prev_ended_eos,
                enable_thinking=enable_thinking,
            )
            suffix_tokens = _encode_no_special(tokenizer, suffix_str)
            if len(tokens) + len(suffix_tokens) >= cfg.max_trajectory_tokens - 16:
                truncated = True
                hit_max_turns_without_answer = True
                break
            tokens.extend(suffix_tokens)
            loss_mask.extend([0] * len(suffix_tokens))
            old_logprobs.extend([0.0] * len(suffix_tokens))

        elif parsed.kind == "malformed":
            obs_text = (
                f"Error: Malformed tool call ({parsed.malformed_reason}). "
                "Either call `search_wiki` with valid XML tags or output your final answer in <answer>...</answer>."
            )
            turns.append(
                TurnTrace(
                    turn_idx=turn_idx,
                    assistant_text=turn_text,
                    tool_response_text=obs_text,
                    malformed_tool_call=True,
                    assistant_tokens_count=len(gen_tokens),
                )
            )
            if turn_idx == cfg.max_turns:
                hit_max_turns_without_answer = True
                break

            suffix_str = build_tool_response_suffix(
                obs_text,
                prev_ended_with_eos=prev_ended_eos,
                enable_thinking=enable_thinking,
            )
            suffix_tokens = _encode_no_special(tokenizer, suffix_str)
            if len(tokens) + len(suffix_tokens) >= cfg.max_trajectory_tokens - 16:
                truncated = True
                hit_max_turns_without_answer = True
                break
            tokens.extend(suffix_tokens)
            loss_mask.extend([0] * len(suffix_tokens))
            old_logprobs.extend([0.0] * len(suffix_tokens))

        else:
            # Final answer produced
            final_answer = parsed.answer_text or ""
            has_answer_tag = parsed.has_answer_tag
            turns.append(
                TurnTrace(
                    turn_idx=turn_idx,
                    assistant_text=turn_text,
                    assistant_tokens_count=len(gen_tokens),
                )
            )
            break

    reward = verifier.evaluate(
        example=example,
        final_answer=final_answer,
        has_answer_tag=has_answer_tag,
        retrieved_titles=list(env.retrieved_titles),
        turns=turns,
        hit_max_turns_without_answer=hit_max_turns_without_answer,
        rubric_weights=rubric_weights,
    )

    return AgentTrajectory(
        task_id=example.task_id,
        question=example.question,
        q_type=example.q_type,
        level=example.level,
        tokens=tokens,
        loss_mask=loss_mask,
        old_logprobs=old_logprobs,
        turns=turns,
        retrieved_titles=list(env.retrieved_titles),
        final_answer=final_answer,
        reward=reward,
        guidance_used=guidance_used,
        truncated=truncated,
    )
