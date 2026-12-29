from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import List

from .config import DEFAULT_EMBED_MODEL, DEFAULT_HOTPOT_RAW_DIR, ExperimentConfig
from .data import build_faiss_index, build_hotpot_mini_wiki
from .eval import evaluate_mode
from .trainer import MLXAgentRLTrainer


def cmd_prepare(args: argparse.Namespace) -> None:
    stats = build_hotpot_mini_wiki(
        output_dir=args.out_dir,
        raw_dir=args.raw_dir,
        n_train=args.n_train,
        n_dev=args.n_dev,
        seed=args.seed,
    )
    print("[prepare] Built HotpotQA splits & corpus:", json.dumps(stats, ensure_ascii=False))
    if not args.skip_index:
        meta = build_faiss_index(
            index_dir=args.out_dir,
            embedding_model_path=args.embed_model,
            embedding_dim=args.embed_dim,
            faiss_threads=args.faiss_threads,
            force_rebuild=args.force_rebuild,
        )
        print("[prepare] FAISS index ready:", json.dumps(meta, ensure_ascii=False))


def cmd_train(args: argparse.Namespace) -> None:
    cfg = ExperimentConfig.from_yaml(args.config)
    if args.steps is not None:
        cfg.grpo.total_steps = args.steps
    if args.batch_size is not None:
        cfg.grpo.batch_size = args.batch_size
    if args.group_size is not None:
        cfg.grpo.group_size = args.group_size
    if args.output_dir is not None:
        cfg.output_dir = args.output_dir
    if args.eval_every is not None:
        cfg.grpo.eval_every = args.eval_every

    trainer = MLXAgentRLTrainer(cfg)
    trainer.train()


def cmd_eval(args: argparse.Namespace) -> None:
    cfg = ExperimentConfig.from_yaml(args.config)
    summary = evaluate_mode(
        cfg=cfg,
        mode=args.mode,
        adapter_path=args.adapter,
        limit=args.limit,
        out_path=args.out,
    )
    print("\n=== Eval Summary ===")
    print(json.dumps(summary, indent=2, ensure_ascii=False))


def cmd_compare(args: argparse.Namespace) -> None:
    rows: List[dict] = []
    for p in args.files:
        path = Path(p)
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        s = data.get("summary", data)
        s["_file"] = path.name
        rows.append(s)

    header = (
        "| Run | Mode | N | EM | F1 | Bridge F1 | Comp F1 | EvRecall | FullEv | AvgCalls | RetErr | ReasErr |\n"
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
    )
    lines = [header]
    for r in rows:
        lines.append(
            f"| {r['_file']} | {r.get('mode', '-')} | {r.get('n', 0)} | "
            f"{r.get('em', 0):.3f} | {r.get('f1', 0):.3f} | "
            f"{r.get('bridge_f1', 0):.3f} | {r.get('comparison_f1', 0):.3f} | "
            f"{r.get('evidence_recall', 0):.3f} | {r.get('full_evidence_rate', 0):.3f} | "
            f"{r.get('avg_tool_calls', 0):.2f} | "
            f"{r.get('retrieval_error_rate', 0):.3f} | {r.get('reasoning_error_rate', 0):.3f} |"
        )
    table = "\n".join(lines)
    print(table)
    if args.out:
        out_p = Path(args.out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(table + "\n", encoding="utf-8")
        print(f"\nSaved comparison table -> {out_p}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Local Multi-Hop Agent-RL on HotpotQA (Apple Silicon MLX)")
    sub = parser.add_subparsers(dest="command", required=True)

    p_prep = sub.add_parser("prepare", help="Sample HotpotQA splits and build Mini-Wiki FAISS index")
    p_prep.add_argument("--out-dir", default="data/hotpot_mini_wiki")
    p_prep.add_argument("--raw-dir", default=DEFAULT_HOTPOT_RAW_DIR)
    p_prep.add_argument("--embed-model", default=DEFAULT_EMBED_MODEL)
    p_prep.add_argument("--embed-dim", type=int, default=512)
    p_prep.add_argument("--n-train", type=int, default=500)
    p_prep.add_argument("--n-dev", type=int, default=100)
    p_prep.add_argument("--faiss-threads", type=int, default=2)
    p_prep.add_argument("--seed", type=int, default=42)
    p_prep.add_argument("--skip-index", action="store_true")
    p_prep.add_argument("--force-rebuild", action="store_true")
    p_prep.set_defaults(func=cmd_prepare)

    p_tr = sub.add_parser("train", help="Run sequential low-concurrency Multi-Turn Agentic GRPO training")
    p_tr.add_argument("--config", default="configs/hotpot_smoke.yaml")
    p_tr.add_argument("--steps", type=int, default=None)
    p_tr.add_argument("--batch-size", type=int, default=None)
    p_tr.add_argument("--group-size", type=int, default=None)
    p_tr.add_argument("--eval-every", type=int, default=None)
    p_tr.add_argument("--output-dir", default=None)
    p_tr.set_defaults(func=cmd_train)

    p_ev = sub.add_parser("eval", help="Evaluate B0 Direct QA, B1 1-Shot RAG, B2 Base Agent, or RL Adapter")
    p_ev.add_argument("--config", default="configs/hotpot_smoke.yaml")
    p_ev.add_argument("--mode", choices=["b0_direct", "b1_rag", "agent"], default="agent")
    p_ev.add_argument("--adapter", default=None)
    p_ev.add_argument("--limit", type=int, default=50)
    p_ev.add_argument("--out", default=None)
    p_ev.set_defaults(func=cmd_eval)

    p_cmp = sub.add_parser("compare", help="Compare multiple eval JSON files into a Markdown table")
    p_cmp.add_argument("files", nargs="+")
    p_cmp.add_argument("--out", default=None)
    p_cmp.set_defaults(func=cmd_compare)

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
