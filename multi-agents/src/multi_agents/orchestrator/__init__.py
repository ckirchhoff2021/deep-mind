"""Multi-agent discussion orchestrator & cross-verification gate."""

from .engine import DiscussionOrchestrator
from .verification import evaluate_consensus, parse_verification_blocks

__all__ = [
    "DiscussionOrchestrator",
    "evaluate_consensus",
    "parse_verification_blocks",
]
