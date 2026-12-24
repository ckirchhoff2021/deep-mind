"""Built-in seed solver and multi-split (train/val/holdout) benchmark template."""

from __future__ import annotations

SEED_SOLVER_TEMPLATE = '''"""Initial naive baseline solver (first-fit packing in input order)."""


def solve(problem: dict) -> list[str]:
    """Select item IDs maximizing total value without exceeding capacity."""
    capacity = int(problem["capacity"])
    chosen = []
    used = 0
    for item in problem["items"]:
        w = int(item["weight"])
        if used + w <= capacity:
            chosen.append(item["id"])
            used += w
    return chosen
'''

BENCHMARK_TEMPLATE = '''"""Multi-split 0/1 Knapsack Optimization Benchmark (train / val / holdout)."""

from __future__ import annotations


def _exact_opt_value(capacity: int, items: list[dict]) -> int:
    dp = [0] * (capacity + 1)
    for item in items:
        w = int(item["weight"])
        v = int(item["value"])
        if w <= 0 or w > capacity:
            continue
        for c in range(capacity, w - 1, -1):
            cand = dp[c - w] + v
            if cand > dp[c]:
                dp[c] = cand
    return dp[capacity]


def get_benchmark_cases() -> list[dict]:
    """Return deterministic train, validation, and holdout test cases."""
    raw_cases = [
        # --- TRAIN SPLIT (visible to Diagnostic Critic) ---
        (
            "train_greedy_trap",
            "train",
            10,
            [
                {"id": "a", "weight": 6, "value": 60},
                {"id": "b", "weight": 5, "value": 50},
                {"id": "c", "weight": 5, "value": 50},
                {"id": "d", "weight": 2, "value": 10},
            ],
        ),
        (
            "train_density_trap",
            "train",
            50,
            [
                {"id": "i1", "weight": 10, "value": 60},
                {"id": "i2", "weight": 20, "value": 100},
                {"id": "i3", "weight": 30, "value": 120},
                {"id": "i4", "weight": 15, "value": 55},
                {"id": "i5", "weight": 25, "value": 95},
            ],
        ),
        (
            "train_heavy_jackpot",
            "train",
            100,
            [
                {"id": "s1", "weight": 2, "value": 3},
                {"id": "s2", "weight": 2, "value": 3},
                {"id": "s3", "weight": 2, "value": 3},
                {"id": "big", "weight": 99, "value": 140},
                {"id": "mid", "weight": 50, "value": 65},
            ],
        ),
        # --- VALIDATION SPLIT (used in search fitness + critic) ---
        (
            "val_medium_mix",
            "val",
            75,
            [
                {"id": "v1", "weight": 12, "value": 24},
                {"id": "v2", "weight": 23, "value": 50},
                {"id": "v3", "weight": 17, "value": 35},
                {"id": "v4", "weight": 31, "value": 70},
                {"id": "v5", "weight": 29, "value": 64},
                {"id": "v6", "weight": 14, "value": 27},
                {"id": "v7", "weight": 19, "value": 41},
                {"id": "v8", "weight": 8, "value": 15},
            ],
        ),
        (
            "val_tight_packing",
            "val",
            60,
            [
                {"id": "t1", "weight": 31, "value": 92},
                {"id": "t2", "weight": 30, "value": 85},
                {"id": "t3", "weight": 30, "value": 85},
                {"id": "t4", "weight": 15, "value": 40},
                {"id": "t5", "weight": 14, "value": 36},
                {"id": "t6", "weight": 11, "value": 28},
            ],
        ),
        # --- HOLDOUT SPLIT (hidden from critic; verified only by Holdout Gatekeeper) ---
        (
            "holdout_adversarial_1",
            "holdout",
            120,
            [
                {"id": "h1", "weight": 41, "value": 84},
                {"id": "h2", "weight": 40, "value": 80},
                {"id": "h3", "weight": 40, "value": 80},
                {"id": "h4", "weight": 40, "value": 80},
                {"id": "h5", "weight": 25, "value": 48},
                {"id": "h6", "weight": 19, "value": 35},
                {"id": "h7", "weight": 33, "value": 62},
                {"id": "h8", "weight": 11, "value": 20},
                {"id": "h9", "weight": 27, "value": 51},
                {"id": "h10", "weight": 14, "value": 25},
            ],
        ),
        (
            "holdout_scale_150",
            "holdout",
            150,
            [
                {"id": f"k{i}", "weight": 7 + ((i * 11) % 37), "value": 15 + ((i * 23) % 85)}
                for i in range(1, 19)
            ],
        ),
        (
            "holdout_edge_empty_fit",
            "holdout",
            10,
            [
                {"id": "e1", "weight": 12, "value": 100},
                {"id": "e2", "weight": 10, "value": 42},
                {"id": "e3", "weight": 6, "value": 25},
                {"id": "e4", "weight": 4, "value": 19},
            ],
        ),
    ]

    cases = []
    for cid, split, cap, items in raw_cases:
        opt = _exact_opt_value(cap, items)
        cases.append(
            {
                "id": cid,
                "split": split,
                "input": {"capacity": cap, "items": items},
                "expected": opt,
                "metadata": {"optimal_value": opt},
            }
        )
    return cases


def score_output(problem: dict, output: object, expected: int, metadata: dict) -> dict:
    """Verify feasibility and score output as ratio of achieved value to exact optimum."""
    if not isinstance(output, (list, tuple)):
        return {"passed": False, "score": 0.0, "error": f"Expected list[str], got {type(output).__name__}"}

    item_map = {it["id"]: it for it in problem["items"]}
    seen = set()
    total_w = 0
    total_v = 0
    for item_id in output:
        if item_id in seen:
            return {"passed": False, "score": 0.0, "error": f"Duplicate item '{item_id}'"}
        if item_id not in item_map:
            return {"passed": False, "score": 0.0, "error": f"Unknown item '{item_id}'"}
        seen.add(item_id)
        total_w += int(item_map[item_id]["weight"])
        total_v += int(item_map[item_id]["value"])

    cap = int(problem["capacity"])
    if total_w > cap:
        return {
            "passed": False,
            "score": 0.0,
            "error": f"Capacity exceeded: {total_w} > {cap}",
        }

    opt = max(1, int(expected))
    ratio = min(1.0, total_v / opt)
    return {
        "passed": ratio >= 0.9999,
        "score": round(ratio, 6),
        "details": {"achieved": total_v, "optimal": opt, "weight_used": total_w, "capacity": cap},
    }
'''
