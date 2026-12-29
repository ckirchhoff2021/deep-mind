from __future__ import annotations

import json
import random
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

from ..config import DEFAULT_HOTPOT_RAW_DIR
from ..types import HotpotExample


def _extract_supporting_titles(raw_item: Dict[str, Any]) -> List[str]:
    seen = set()
    titles: List[str] = []
    for pair in raw_item.get("supporting_facts", []):
        if not pair:
            continue
        title = str(pair[0]).strip()
        if title and title not in seen:
            seen.add(title)
            titles.append(title)
    return titles


def _to_example(raw_item: Dict[str, Any], split: str) -> HotpotExample:
    ctx_titles = [str(c[0]).strip() for c in raw_item.get("context", []) if c]
    return HotpotExample(
        task_id=str(raw_item["_id"]),
        question=str(raw_item["question"]).strip(),
        answer=str(raw_item["answer"]).strip(),
        supporting_titles=_extract_supporting_titles(raw_item),
        q_type=str(raw_item.get("type", "bridge")),
        level=str(raw_item.get("level", "medium")),
        split=split,
        gold_context_titles=ctx_titles,
    )


def _stratified_sample_train(
    raw_items: List[Dict[str, Any]],
    n_total: int,
    rng: random.Random,
    bridge_ratio: float = 0.70,
) -> List[Dict[str, Any]]:
    """Sample balanced (bridge/comparison) x (easy/medium/hard) training examples."""
    n_bridge = int(round(n_total * bridge_ratio))
    n_comp = n_total - n_bridge
    level_ratios = {"easy": 0.20, "medium": 0.50, "hard": 0.30}

    buckets: Dict[Tuple[str, str], List[Dict[str, Any]]] = defaultdict(list)
    for item in raw_items:
        q_type = str(item.get("type", "bridge"))
        level = str(item.get("level", "medium"))
        if not item.get("supporting_facts") or not item.get("context"):
            continue
        buckets[(q_type, level)].append(item)

    for items in buckets.values():
        rng.shuffle(items)

    selected: List[Dict[str, Any]] = []
    used_ids = set()

    for q_type, target_type_n in [("bridge", n_bridge), ("comparison", n_comp)]:
        allocated = 0
        for idx, (lvl, ratio) in enumerate(level_ratios.items()):
            quota = (
                target_type_n - allocated
                if idx == len(level_ratios) - 1
                else int(round(target_type_n * ratio))
            )
            pool = buckets.get((q_type, lvl), [])
            take = min(quota, len(pool))
            for item in pool[:take]:
                selected.append(item)
                used_ids.add(item["_id"])
            allocated += take

    # Top up if any bucket was smaller than requested
    if len(selected) < n_total:
        remaining = [it for it in raw_items if it["_id"] not in used_ids and it.get("supporting_facts")]
        rng.shuffle(remaining)
        selected.extend(remaining[: n_total - len(selected)])

    rng.shuffle(selected)
    return selected[:n_total]


def _stratified_sample_dev(
    raw_items: List[Dict[str, Any]],
    n_total: int,
    exclude_ids: set[str],
    rng: random.Random,
    bridge_ratio: float = 0.70,
) -> List[Dict[str, Any]]:
    n_bridge = int(round(n_total * bridge_ratio))
    n_comp = n_total - n_bridge

    by_type: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for item in raw_items:
        if item["_id"] in exclude_ids:
            continue
        if not item.get("supporting_facts") or not item.get("context"):
            continue
        by_type[str(item.get("type", "bridge"))].append(item)

    for items in by_type.values():
        rng.shuffle(items)

    selected: List[Dict[str, Any]] = []
    selected.extend(by_type["bridge"][:n_bridge])
    selected.extend(by_type["comparison"][:n_comp])

    if len(selected) < n_total:
        chosen_ids = {it["_id"] for it in selected}
        rest = [it for it in raw_items if it["_id"] not in exclude_ids and it["_id"] not in chosen_ids]
        rng.shuffle(rest)
        selected.extend(rest[: n_total - len(selected)])

    rng.shuffle(selected)
    return selected[:n_total]


def _collect_dedup_corpus(items: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Collect unique Wikipedia paragraphs by title (keeping longest version if duplicated)."""
    docs_by_title: Dict[str, str] = {}
    for item in items:
        for pair in item.get("context", []):
            if not pair or len(pair) < 2:
                continue
            title = str(pair[0]).strip()
            sents = pair[1]
            text = " ".join(str(s).strip() for s in sents if str(s).strip())
            if not title or not text:
                continue
            prev = docs_by_title.get(title)
            if prev is None or len(text) > len(prev):
                docs_by_title[title] = text

    sorted_titles = sorted(docs_by_title.keys())
    return [
        {"doc_id": idx, "title": title, "text": docs_by_title[title]}
        for idx, title in enumerate(sorted_titles)
    ]


def build_hotpot_mini_wiki(
    output_dir: str | Path = "data/hotpot_mini_wiki",
    raw_dir: str | Path = DEFAULT_HOTPOT_RAW_DIR,
    n_train: int = 500,
    n_dev: int = 100,
    seed: int = 42,
) -> Dict[str, Any]:
    """Create stratified train/dev splits and a shared deduplicated Mini-Wiki corpus."""
    raw_path = Path(raw_dir)
    train_raw_file = raw_path / "hotpot_train_v1.1.json"
    dev_raw_file = raw_path / "hotpot_dev_distractor_v1.json"

    if not train_raw_file.exists() or not dev_raw_file.exists():
        raise FileNotFoundError(
            f"HotpotQA raw files not found under {raw_path}. "
            "Expected hotpot_train_v1.1.json and hotpot_dev_distractor_v1.json."
        )

    rng = random.Random(seed)
    with open(train_raw_file, "r", encoding="utf-8") as f:
        train_raw = json.load(f)
    with open(dev_raw_file, "r", encoding="utf-8") as f:
        dev_raw = json.load(f)

    sampled_train_raw = _stratified_sample_train(train_raw, n_train, rng=rng)
    train_ids = {x["_id"] for x in sampled_train_raw}
    sampled_dev_raw = _stratified_sample_dev(dev_raw, n_dev, exclude_ids=train_ids, rng=rng)

    corpus = _collect_dedup_corpus(sampled_train_raw + sampled_dev_raw)
    corpus_titles = {d["title"] for d in corpus}

    train_examples = [_to_example(x, split="train") for x in sampled_train_raw]
    dev_examples = [_to_example(x, split="dev") for x in sampled_dev_raw]

    # Verify supporting facts coverage in corpus
    missing_sf = 0
    for ex in train_examples + dev_examples:
        for t in ex.supporting_titles:
            if t not in corpus_titles:
                missing_sf += 1

    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)

    with open(out / "train.jsonl", "w", encoding="utf-8") as f:
        for ex in train_examples:
            f.write(json.dumps(ex.to_dict(), ensure_ascii=False) + "\n")

    with open(out / "dev.jsonl", "w", encoding="utf-8") as f:
        for ex in dev_examples:
            f.write(json.dumps(ex.to_dict(), ensure_ascii=False) + "\n")

    with open(out / "corpus.jsonl", "w", encoding="utf-8") as f:
        for doc in corpus:
            f.write(json.dumps(doc, ensure_ascii=False) + "\n")

    stats = {
        "n_train": len(train_examples),
        "n_dev": len(dev_examples),
        "n_corpus_docs": len(corpus),
        "missing_supporting_titles": missing_sf,
        "train_types": dict(Counter(e.q_type for e in train_examples)),
        "train_levels": dict(Counter(e.level for e in train_examples)),
        "dev_types": dict(Counter(e.q_type for e in dev_examples)),
        "dev_levels": dict(Counter(e.level for e in dev_examples)),
        "seed": seed,
    }
    with open(out / "stats.json", "w", encoding="utf-8") as f:
        json.dump(stats, f, indent=2, ensure_ascii=False)

    return stats


def load_examples_jsonl(path: str | Path, limit: int | None = None) -> List[HotpotExample]:
    examples: List[HotpotExample] = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            examples.append(HotpotExample.from_dict(json.loads(line)))
            if limit is not None and len(examples) >= limit:
                break
    return examples
