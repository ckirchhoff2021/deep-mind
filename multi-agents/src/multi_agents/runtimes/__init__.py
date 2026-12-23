"""Pluggable dual-runtime layer: Native OpenAI AsyncOpenAI + DeepAgents."""

from .base import AgentRuntime, EventEmitter, TurnContext, TurnResult, build_system_prompt, extract_mentions
from .deepagents_runtime import DeepAgentsRuntime
from .deepagents_supervisor import DeepAgentsSupervisorRunner
from .native_openai import NativeOpenAIRuntime

__all__ = [
    "AgentRuntime",
    "DeepAgentsRuntime",
    "DeepAgentsSupervisorRunner",
    "EventEmitter",
    "NativeOpenAIRuntime",
    "TurnContext",
    "TurnResult",
    "build_system_prompt",
    "extract_mentions",
]
