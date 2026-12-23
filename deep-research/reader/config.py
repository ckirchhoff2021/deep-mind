"""配置管理：显式加载 research-cli/.env 并定义路径与模型档位。"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
DOCS_DIR = BASE_DIR / "docs"
DATA_DIR = BASE_DIR / "reader_data"
DB_PATH = DATA_DIR / "reader.db"
STATIC_DIR = Path(__file__).resolve().parent / "static"

RESEARCH_CLI_ENV = Path("/Users/chenxiang/Downloads/Git/research-cli/.env")
if RESEARCH_CLI_ENV.exists():
    load_dotenv(RESEARCH_CLI_ENV, override=False)

# 长文档直接注入阈值（字符数）；超过此值时按段落相关性筛选上下文
MAX_CONTEXT_CHARS = int(os.getenv("READER_MAX_CONTEXT_CHARS", "48000"))
DEFAULT_MODEL_ID = "brain"


@dataclass(frozen=True)
class ModelProfile:
    id: str
    label: str
    description: str
    api_key: str
    base_url: str
    model_name: str

    @property
    def available(self) -> bool:
        return bool(self.api_key and self.base_url and self.model_name)

    def public_dict(self) -> dict[str, object]:
        """仅暴露非敏感展示字段，严禁返回 api_key / base_url。"""
        return {
            "id": self.id,
            "label": self.label,
            "description": self.description,
            "model_name": self.model_name,
            "available": self.available,
        }


def _normalize_base_url(url: str) -> str:
    cleaned = (url or "").strip().rstrip("/")
    for suffix in ("/chat/completions", "/completions"):
        if cleaned.endswith(suffix):
            cleaned = cleaned[: -len(suffix)].rstrip("/")
    return cleaned


def load_model_profiles() -> dict[str, ModelProfile]:
    specs = [
        ("brain", "BRAIN 主模型", "高质量深度摘要、问答与结构化笔记", "BRAIN"),
        ("lite", "LITE 轻量模型", "响应更快、成本更低的云端模型", "LITE"),
        ("small", "SMALL 本地模型", "本地部署小模型（需本地服务在线）", "SMALL"),
    ]
    profiles: dict[str, ModelProfile] = {}
    for profile_id, label, desc, prefix in specs:
        profiles[profile_id] = ModelProfile(
            id=profile_id,
            label=label,
            description=desc,
            api_key=os.getenv(f"{prefix}_API_KEY", "").strip(),
            base_url=_normalize_base_url(os.getenv(f"{prefix}_API_URL", "")),
            model_name=os.getenv(f"{prefix}_MODEL_NAME", "").strip(),
        )
    return profiles


def get_model_profile(model_id: str | None) -> ModelProfile:
    profiles = load_model_profiles()
    target = (model_id or DEFAULT_MODEL_ID).strip().lower()
    if target in profiles and profiles[target].available:
        return profiles[target]
    for fallback in (DEFAULT_MODEL_ID, "lite", "small"):
        if profiles[fallback].available:
            return profiles[fallback]
    raise RuntimeError(
        "未检测到可用的 LLM 配置，请检查 /Users/chenxiang/Downloads/Git/research-cli/.env 中的 BRAIN_*/LITE_*/SMALL_* 变量。"
    )
