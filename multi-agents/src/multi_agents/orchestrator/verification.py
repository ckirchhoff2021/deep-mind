"""Structured cross-verification parser and consensus evaluation."""

from __future__ import annotations

import json
import re
from typing import Any

from multi_agents.models import AgentProfile, VerdictKind, VerificationRecord

FENCED_VERIFICATION_RE = re.compile(
    r"```(?:verification|json)\s*\n(.*?)\n```",
    re.DOTALL | re.IGNORECASE,
)


def _normalize_verdict(raw: str | None) -> VerdictKind:
    text = (raw or "").strip().upper()
    if text in {"PASS", "APPROVED", "OK", "VERIFIED"}:
        return "PASS"
    if text in {"DISPUTE", "REJECT", "REJECTED", "FAIL", "FAILED"}:
        return "DISPUTE"
    return "NEEDS_REVISION"


def _as_str_list(val: Any) -> list[str]:
    if isinstance(val, list):
        return [str(v).strip() for v in val if str(v).strip()]
    if isinstance(val, str) and val.strip():
        return [val.strip()]
    return []


def parse_verification_blocks(
    *,
    session_id: str,
    round_num: int,
    verifier: AgentProfile,
    text: str,
    message_id: str | None = None,
    fallback_target: str = "all",
) -> list[VerificationRecord]:
    """Extract one or more structured VerificationRecord items from a verifier's reply."""
    records: list[VerificationRecord] = []

    for match in FENCED_VERIFICATION_RE.finditer(text):
        raw_block = match.group(1).strip()
        try:
            parsed = json.loads(raw_block)
        except json.JSONDecodeError:
            continue
        items = parsed if isinstance(parsed, list) else [parsed]
        for item in items:
            if not isinstance(item, dict) or "verdict" not in item:
                continue
            try:
                conf = float(item.get("confidence", 0.75))
            except (TypeError, ValueError):
                conf = 0.75
            conf = max(0.0, min(1.0, conf))
            records.append(
                VerificationRecord(
                    session_id=session_id,
                    round_num=round_num,
                    verifier_id=verifier.id,
                    verifier_name=verifier.name,
                    target_agent=str(item.get("target_agent") or fallback_target),
                    verdict=_normalize_verdict(str(item.get("verdict"))),
                    confidence=conf,
                    summary=str(item.get("summary") or "结构化核验完成")[:500],
                    evidence=_as_str_list(item.get("evidence")),
                    issues=_as_str_list(item.get("issues")),
                    message_id=message_id,
                )
            )

    if records:
        return records

    # Heuristic fallback when model replies without fenced JSON block
    upper = text.upper()
    if "NEEDS_REVISION" in upper or "需修订" in text or "需要修改" in text:
        verdict: VerdictKind = "NEEDS_REVISION"
    elif "DISPUTE" in upper or "存在分歧" in text or "否决" in text:
        verdict = "DISPUTE"
    elif "PASS" in upper or "通过验证" in text or "核验通过" in text:
        verdict = "PASS"
    else:
        verdict = "NEEDS_REVISION"

    first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), "已完成核验")
    return [
        VerificationRecord(
            session_id=session_id,
            round_num=round_num,
            verifier_id=verifier.id,
            verifier_name=verifier.name,
            target_agent=fallback_target,
            verdict=verdict,
            confidence=0.65,
            summary=first_line[:240],
            evidence=[],
            issues=[] if verdict == "PASS" else [first_line[:240]],
            message_id=message_id,
        )
    ]


def evaluate_consensus(
    verifications: list[VerificationRecord],
) -> tuple[bool, list[str]]:
    """Determine if all latest verifications in a round passed and collect blocking issues."""
    if not verifications:
        return False, ["尚未产生有效交叉验证记录"]

    blocking: list[str] = []
    all_pass = True
    for rec in verifications:
        if rec.verdict != "PASS":
            all_pass = False
            if rec.issues:
                for issue in rec.issues:
                    blocking.append(f"[{rec.verifier_name} -> {rec.target_agent} ({rec.verdict})] {issue}")
            else:
                blocking.append(f"[{rec.verifier_name} -> {rec.target_agent} ({rec.verdict})] {rec.summary}")
    return all_pass, blocking
