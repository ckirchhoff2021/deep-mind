from __future__ import annotations

import contextlib
import math
from typing import Dict, Iterator, List, Tuple


def compute_group_advantages(
    rewards: List[float],
    normalize_by_std: bool = True,
    eps: float = 1e-6,
) -> List[float]:
    """Compute GRPO group-relative advantages; returns all zeros if group variance collapses."""
    n = len(rewards)
    if n == 0:
        return []
    mean_r = sum(rewards) / n
    var_r = sum((r - mean_r) ** 2 for r in rewards) / n
    std_r = math.sqrt(var_r)
    if std_r < eps:
        return [0.0] * n
    if normalize_by_std:
        return [(r - mean_r) / (std_r + eps) for r in rewards]
    return [r - mean_r for r in rewards]


@contextlib.contextmanager
def disable_lora_scales(model) -> Iterator[None]:
    """
    Temporarily zero out LoRA scale on all LoRA layers to obtain exact frozen
    reference policy logits with zero extra memory overhead.
    """
    saved: List[Tuple[object, float]] = []
    for _, module in model.named_modules():
        if hasattr(module, "lora_a") and hasattr(module, "lora_b") and hasattr(module, "scale"):
            saved.append((module, module.scale))
            module.scale = 0.0
    try:
        yield
    finally:
        for module, orig_scale in saved:
            module.scale = orig_scale


def extract_active_positions(
    tokens: List[int],
    loss_mask: List[int],
    old_logprobs: List[float],
) -> Tuple[List[int], List[int], List[int], List[float]]:
    """
    Align next-token prediction inputs/targets with loss_mask.
    For sequence [t_0, ..., t_{N-1}]:
      inputs  = tokens[:-1]
      targets = tokens[1:]
      active_pos = [j for j in range(N - 1) if loss_mask[j + 1] == 1]
    Returns (inputs, active_positions, active_targets, active_old_logprobs).
    """
    if len(tokens) != len(loss_mask) or len(tokens) != len(old_logprobs):
        raise ValueError(
            f"Length mismatch: tokens={len(tokens)}, loss_mask={len(loss_mask)}, old_logprobs={len(old_logprobs)}"
        )
    if len(tokens) < 2:
        return [], [], [], []

    inputs = tokens[:-1]
    active_pos: List[int] = []
    active_targets: List[int] = []
    active_old_lps: List[float] = []

    for j in range(len(tokens) - 1):
        if loss_mask[j + 1] == 1:
            active_pos.append(j)
            active_targets.append(tokens[j + 1])
            active_old_lps.append(old_logprobs[j + 1])

    return inputs, active_pos, active_targets, active_old_lps


def supports_frozen_prefix_split(model) -> bool:
    """Check if model exposes language_model.model.layers (e.g. Qwen3.5 MLX)."""
    lm = getattr(model, "language_model", None)
    body = getattr(lm, "model", None) if lm is not None else getattr(model, "model", None)
    return (
        body is not None
        and hasattr(body, "embed_tokens")
        and hasattr(body, "norm")
        and hasattr(model, "layers")
    )


def _get_lm_and_body(model):
    lm = getattr(model, "language_model", None)
    if lm is not None and hasattr(lm, "model"):
        return lm, lm.model
    return model, model.model


def forward_frozen_prefix(model, inputs_list: List[int], split_idx: int):
    """
    Run frozen lower layers [0 : split_idx] strictly in fast eval() mode (using fast Metal
    GatedDeltaNet kernels with zero backward graph) and return stop_gradient hidden states + masks.
    The returned hidden state `h` is shared by BOTH reference KL and trainable suffix backward!
    """
    import mlx.core as mx
    from mlx_lm.models.base import create_attention_mask, create_ssm_mask

    _, body = _get_lm_and_body(model)
    layers = model.layers

    # Ensure prefix layers stay in fast eval() kernel mode
    for layer in layers[:split_idx]:
        layer.eval()

    ids = mx.array(inputs_list, dtype=mx.int32)[None, :]  # [1, N-1]
    h = body.embed_tokens(ids)
    fa_mask = create_attention_mask(h, None)
    ssm_mask = create_ssm_mask(h, None) if any(getattr(l, "is_linear", False) for l in layers) else None

    for layer in layers[:split_idx]:
        mask = ssm_mask if getattr(layer, "is_linear", False) else fa_mask
        h = layer(h, mask=mask, cache=None)

    h = mx.stop_gradient(h)
    mx.eval(h)
    return h, fa_mask, ssm_mask


def suffix_masked_logprobs(
    model,
    h_prefix,
    fa_mask,
    ssm_mask,
    split_idx: int,
    active_pos: List[int],
    active_targets: List[int],
    use_grad_checkpoint: bool = False,
):
    """
    Run ONLY trainable top layers [split_idx :] on cached `h_prefix`, and project ONLY
    assistant-generated positions (`active_pos`) through lm_head/embed_tokens.as_linear.
    When `use_grad_checkpoint=True`, wraps each trainable layer in `mx.checkpoint` so peak
    memory stays O(1) in `lora_num_layers` (~12.7 GB even for 8 layers @ seq=1024).
    """
    import mlx.core as mx

    lm, body = _get_lm_and_body(model)
    x = h_prefix
    for layer in model.layers[split_idx:]:
        mask = ssm_mask if getattr(layer, "is_linear", False) else fa_mask
        if use_grad_checkpoint:
            def _ckpt_layer(params, x_in, _layer=layer, _mask=mask):
                _layer.update(params)
                return _layer(x_in, mask=_mask, cache=None)

            x = mx.checkpoint(_ckpt_layer)(layer.trainable_parameters(), x)
        else:
            x = layer(x, mask=mask, cache=None)
    x = body.norm(x)

    pos_arr = mx.array(active_pos, dtype=mx.int32)
    tgt_arr = mx.array(active_targets, dtype=mx.int32)
    x_act = mx.take(x[0], pos_arr, axis=0)  # [M, H]

    lm_args = getattr(lm, "args", None)
    tie_emb = bool(getattr(lm_args, "tie_word_embeddings", False))
    if tie_emb or not hasattr(lm, "lm_head"):
        active_logits = body.embed_tokens.as_linear(x_act).astype(mx.float32)
    else:
        active_logits = lm.lm_head(x_act).astype(mx.float32)

    log_probs = active_logits - mx.logsumexp(active_logits, axis=-1, keepdims=True)
    token_lp = mx.take_along_axis(log_probs, tgt_arr[:, None], axis=-1).squeeze(-1)
    return token_lp


def suffix_masked_grpo_loss(
    model,
    h_prefix,
    fa_mask,
    ssm_mask,
    split_idx: int,
    active_pos: List[int],
    active_targets: List[int],
    old_logprobs,
    ref_logprobs,
    advantage: float,
    clip_eps: float = 0.2,
    kl_coef: float = 0.04,
    use_grad_checkpoint: bool = True,
):
    """Token-masked Clipped GRPO + Schulman k3 KL computed over trainable suffix layers."""
    import mlx.core as mx

    cur_lp = suffix_masked_logprobs(
        model,
        h_prefix,
        fa_mask,
        ssm_mask,
        split_idx,
        active_pos,
        active_targets,
        use_grad_checkpoint=use_grad_checkpoint,
    )
    log_ratio = mx.clip(cur_lp - old_logprobs, -10.0, 10.0)
    ratio = mx.exp(log_ratio)

    adv = mx.array(advantage, dtype=mx.float32)
    surr1 = ratio * adv
    surr2 = mx.clip(ratio, 1.0 - clip_eps, 1.0 + clip_eps) * adv
    pg_loss = -mx.mean(mx.minimum(surr1, surr2))

    ref_diff = mx.clip(ref_logprobs - cur_lp, -10.0, 10.0)
    kl_loss = mx.mean(mx.exp(ref_diff) - ref_diff - 1.0)

    total_loss = pg_loss + kl_coef * kl_loss
    return total_loss, (pg_loss, kl_loss)


def masked_token_logprobs(
    model,
    inputs_list: List[int],
    active_pos: List[int],
    active_targets: List[int],
):
    """Fallback full-model masked token logprobs for generic MLX models."""
    import mlx.core as mx

    if not active_pos:
        raise ValueError("active_pos must be non-empty.")

    inputs = mx.array(inputs_list, dtype=mx.int32)[None, :]
    pos_arr = mx.array(active_pos, dtype=mx.int32)
    tgt_arr = mx.array(active_targets, dtype=mx.int32)

    logits = model(inputs)[0]
    active_logits = mx.take(logits, pos_arr, axis=0).astype(mx.float32)
    log_probs = active_logits - mx.logsumexp(active_logits, axis=-1, keepdims=True)
    token_lp = mx.take_along_axis(log_probs, tgt_arr[:, None], axis=-1).squeeze(-1)
    return token_lp


def masked_grpo_rollout_loss(
    model,
    inputs_list: List[int],
    active_pos: List[int],
    active_targets: List[int],
    old_logprobs,
    ref_logprobs,
    advantage: float,
    clip_eps: float = 0.2,
    kl_coef: float = 0.04,
):
    """Fallback full-model Token-masked Clipped GRPO + Schulman k3 KL."""
    import mlx.core as mx

    cur_lp = masked_token_logprobs(model, inputs_list, active_pos, active_targets)
    log_ratio = mx.clip(cur_lp - old_logprobs, -10.0, 10.0)
    ratio = mx.exp(log_ratio)

    adv = mx.array(advantage, dtype=mx.float32)
    surr1 = ratio * adv
    surr2 = mx.clip(ratio, 1.0 - clip_eps, 1.0 + clip_eps) * adv
    pg_loss = -mx.mean(mx.minimum(surr1, surr2))

    ref_diff = mx.clip(ref_logprobs - cur_lp, -10.0, 10.0)
    kl_loss = mx.mean(mx.exp(ref_diff) - ref_diff - 1.0)

    total_loss = pg_loss + kl_coef * kl_loss
    return total_loss, (pg_loss, kl_loss)


def accumulate_grads(acc: Dict | None, new_grads: Dict, scale: float = 1.0):
    """Tree-accumulate gradients in MLX."""
    from mlx.utils import tree_map

    if acc is None:
        return tree_map(lambda g: g * scale, new_grads)
    return tree_map(lambda a, g: a + g * scale, acc, new_grads)
