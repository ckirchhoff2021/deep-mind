"""Custom exceptions for RSI-CLI."""

from __future__ import annotations


class RSIError(Exception):
    """Base exception for all RSI framework errors."""


class SafetyViolationError(RSIError):
    """Raised when candidate code violates static or runtime safety guardrails."""

    def __init__(self, violations: list[str]) -> None:
        self.violations = violations
        super().__init__("Safety violations detected: " + "; ".join(violations))


class SandboxTimeoutError(RSIError):
    """Raised when candidate execution exceeds the configured timeout."""


class BudgetExceededError(RSIError):
    """Raised when an RSI run exhausts its configured compute/call/time budget."""


class ProviderError(RSIError):
    """Raised when an LLM backend fails to produce a valid completion."""
