"""Configuration management reusing research-cli runtimes, checkpoints, and .env."""
from __future__ import annotations

import os
import platform
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dotenv import dotenv_values

DEFAULT_RESEARCH_ROOT = Path("/Users/chenxiang/Downloads/Git/research-cli")
DEFAULT_ARK_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3"
DEFAULT_VIDEO_MODEL_ALIAS = "seedance2.6"

PROXY_ENV_KEYS = (
    "http_proxy",
    "https_proxy",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "all_proxy",
    "ALL_PROXY",
)


def repo_root() -> Path:
    env_root = os.environ.get("MEDIA_CLI_ROOT", "").strip()
    if env_root:
        return Path(env_root).expanduser().resolve()
    return Path(__file__).resolve().parents[3]


def research_root() -> Path:
    env_root = os.environ.get("MEDIA_CLI_RESEARCH_ROOT", "").strip()
    if env_root:
        return Path(env_root).expanduser().resolve()
    return DEFAULT_RESEARCH_ROOT


def output_root() -> Path:
    env_out = os.environ.get("MEDIA_CLI_OUTPUT_DIR", "").strip()
    if env_out:
        p = Path(env_out).expanduser().resolve()
    else:
        p = repo_root() / "outputs"
    p.mkdir(parents=True, exist_ok=True)
    return p


def strip_proxy_env() -> None:
    """Clear local proxy vars so domestic Ark/Volcengine APIs connect directly (legacy fallback)."""
    for k in PROXY_ENV_KEYS:
        os.environ.pop(k, None)


def no_proxy_httpx_client(timeout: float = 180.0) -> Any:
    """Return an httpx.Client that bypasses system proxy env vars without mutating os.environ."""
    import httpx

    return httpx.Client(trust_env=False, timeout=timeout)


def no_proxy_requests_session() -> Any:
    """Return a requests.Session that bypasses system proxy env vars without mutating os.environ."""
    import requests

    sess = requests.Session()
    sess.trust_env = False
    return sess


def _clean_val(raw: str | None) -> str:
    if raw is None:
        return ""
    val = str(raw).strip()
    if not val:
        return ""
    # Strip surrounding quotes
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
        return val[1:-1].strip()
    # Strip trailing inline comment for unquoted values (e.g. "ep-xxx # old-ep")
    if " #" in val:
        val = val.split(" #", 1)[0].strip()
    elif "\t#" in val:
        val = val.split("\t#", 1)[0].strip()
    return val.strip()


def _parse_dotenv_file(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    raw = dotenv_values(path)
    out: dict[str, str] = {}
    for k, v in raw.items():
        if not k:
            continue
        key = k.strip()
        val = _clean_val(v)
        if val:
            out[key] = val
    return out


def env_candidate_paths() -> list[Path]:
    paths: list[Path] = []
    explicit = os.environ.get("MEDIA_CLI_ENV_FILE", "").strip()
    if explicit:
        paths.append(Path(explicit).expanduser().resolve())
    paths.append(repo_root() / ".env")
    paths.append(research_root() / ".env")
    # Deduplicate preserving order
    dedup: list[Path] = []
    seen: set[str] = set()
    for p in paths:
        key = str(p)
        if key not in seen:
            seen.add(key)
            dedup.append(p)
    return dedup


def load_merged_env() -> tuple[dict[str, str], list[str]]:
    """Load merged env values with precedence: process env > explicit > local .env > research-cli .env."""
    merged: dict[str, str] = {}
    loaded_files: list[str] = []
    # Load lowest precedence first, then overwrite with higher precedence
    for path in reversed(env_candidate_paths()):
        if path.is_file():
            merged.update(_parse_dotenv_file(path))
            loaded_files.append(str(path))
    # Explicit process env always wins (do not strip inline '#' comments or quotes from real env vars)
    for k, v in os.environ.items():
        cleaned = str(v).strip()
        if cleaned:
            merged[k] = cleaned
    loaded_files.reverse()
    return merged, loaded_files


@dataclass(frozen=True)
class ModelEndpoint:
    alias: str
    base_url: str
    api_key: str
    model: str

    @property
    def ready(self) -> bool:
        return bool(self.base_url and self.api_key and self.model)


@dataclass(frozen=True)
class TTSConfig:
    appid: str
    access_token: str
    cluster: str
    host: str
    uid: str

    @property
    def ready(self) -> bool:
        return bool(
            self.appid
            and self.access_token
            and self.cluster
            and self.host
            and "example.com" not in self.host
        )

    @property
    def api_url(self) -> str:
        return f"https://{self.host}/api/v1/tts"


class Settings:
    """Resolved runtime settings and asset paths."""

    def __init__(self) -> None:
        self.repo_root = repo_root()
        self.research_root = research_root()
        self.output_root = output_root()
        self.env, self.loaded_env_files = load_merged_env()

    def get(self, key: str, default: str = "") -> str:
        return self.env.get(key, default)

    # ── Virtualenv & asset paths in research-cli ──
    @property
    def venv_main(self) -> Path:
        return self.research_root / ".venv" / "bin" / "python"

    @property
    def venv_tts(self) -> Path:
        return self.research_root / ".venv-tts" / "bin" / "python"

    @property
    def venv_cosyvoice(self) -> Path:
        return self.research_root / ".venv-cosyvoice" / "bin" / "python"

    @property
    def checkpoints_dir(self) -> Path:
        return self.research_root / "checkpoints"

    @property
    def workers_dir(self) -> Path:
        return self.repo_root / "workers"

    @property
    def image_presets_dir(self) -> Path:
        return self.research_root / "skills" / "image-generator" / "presets"

    @property
    def image_models_dir(self) -> Path:
        return self.research_root / "skills" / "image-generator" / "models"

    @property
    def video_presets_dir(self) -> Path:
        return self.research_root / "skills" / "video-generator" / "presets"

    @property
    def voice_list_path(self) -> Path:
        return self.research_root / "skills" / "speech-generator" / "assets" / "voice_list.json"

    @property
    def research_voice_profiles_dir(self) -> Path:
        return self.research_root / "outputs" / "25_语音实验室"

    # ── API Endpoints ──
    def image_endpoint(self, model_override: str | None = None) -> ModelEndpoint:
        return ModelEndpoint(
            alias="seedream",
            base_url=self.get("IMAGE_GEN_BASE_URL", DEFAULT_ARK_BASE_URL),
            api_key=self.get("IMAGE_GEN_API_KEY") or self.get("ARK_API_KEY"),
            model=(model_override or self.get("IMAGE_GEN_MODEL")).strip(),
        )

    def default_video_model_alias(self) -> str:
        return self.get("MEDIA_CLI_VIDEO_MODEL", DEFAULT_VIDEO_MODEL_ALIAS).strip() or DEFAULT_VIDEO_MODEL_ALIAS

    def video_endpoint(self, model_spec: str | None = None) -> ModelEndpoint:
        """Resolve seedance2.6 / seedance2.0 / explicit endpoint ID."""
        spec = (model_spec or self.default_video_model_alias()).strip()
        norm = spec.lower().replace("_", ".").replace("-", ".")
        if norm in ("seedance2.6", "2.6", "seedance26", "v2.6"):
            return ModelEndpoint(
                alias="seedance2.6",
                base_url=self.get("SEEDANCE_2_6_API_URL") or self.get("VIDEO_GEN_BASE_URL", DEFAULT_ARK_BASE_URL),
                api_key=self.get("SEEDANCE_2_6_API_KEY") or self.get("VIDEO_GEN_API_KEY") or self.get("ARK_API_KEY"),
                model=self.get("SEEDANCE_2_6_MODEL_NAME"),
            )
        if norm in ("seedance2.0", "2.0", "seedance20", "v2.0", "seedance2"):
            return ModelEndpoint(
                alias="seedance2.0",
                base_url=self.get("VIDEO_GEN_BASE_URL", DEFAULT_ARK_BASE_URL),
                api_key=self.get("VIDEO_GEN_API_KEY") or self.get("ARK_API_KEY"),
                model=self.get("VIDEO_GEN_MODEL"),
            )
        # Explicit endpoint ID (e.g. ep-2026...) — inherit 2.6 key if matches 2.6 model, else VIDEO_GEN
        if spec == self.get("SEEDANCE_2_6_MODEL_NAME"):
            return ModelEndpoint(
                alias="seedance2.6",
                base_url=self.get("SEEDANCE_2_6_API_URL") or self.get("VIDEO_GEN_BASE_URL", DEFAULT_ARK_BASE_URL),
                api_key=self.get("SEEDANCE_2_6_API_KEY") or self.get("VIDEO_GEN_API_KEY") or self.get("ARK_API_KEY"),
                model=spec,
            )
        return ModelEndpoint(
            alias=spec,
            base_url=self.get("VIDEO_GEN_BASE_URL", DEFAULT_ARK_BASE_URL),
            api_key=self.get("VIDEO_GEN_API_KEY") or self.get("ARK_API_KEY"),
            model=spec,
        )

    def brain_endpoint(self, model_override: str | None = None) -> ModelEndpoint:
        return ModelEndpoint(
            alias="brain",
            base_url=self.get("BRAIN_API_URL") or self.get("ARK_BASE_URL", DEFAULT_ARK_BASE_URL),
            api_key=self.get("BRAIN_API_KEY") or self.get("ARK_API_KEY"),
            model=(model_override or self.get("BRAIN_MODEL_NAME")).strip(),
        )

    def vision_endpoint(self, model_override: str | None = None) -> ModelEndpoint:
        return ModelEndpoint(
            alias="vision",
            base_url=self.get("VISION_API_URL") or self.get("BRAIN_API_URL", DEFAULT_ARK_BASE_URL),
            api_key=self.get("VISION_API_KEY") or self.get("BRAIN_API_KEY") or self.get("ARK_API_KEY"),
            model=(model_override or self.get("VISION_MODEL_NAME") or self.get("BRAIN_MODEL_NAME")).strip(),
        )

    def speech_endpoint(self, model_override: str | None = None) -> ModelEndpoint:
        return ModelEndpoint(
            alias="speech",
            base_url=self.get("SPEECH_BASE_URL", DEFAULT_ARK_BASE_URL),
            api_key=self.get("SPEECH_API_KEY") or self.get("ARK_API_KEY"),
            model=(model_override or self.get("SPEECH_MODEL")).strip(),
        )

    def tts_config(self) -> TTSConfig:
        return TTSConfig(
            appid=self.get("TTS_APPID") or self.get("TTS_APP_ID"),
            access_token=self.get("TTS_ACCESS_TOKEN"),
            cluster=self.get("TTS_CLUSTER", "volcano_tts"),
            host=self.get("TTS_HOST", "openspeech.bytedance.com"),
            uid=self.get("TTS_UID", "media-cli"),
        )

    def summary_dict(self) -> dict[str, Any]:
        """Safe diagnostic snapshot with secrets never exposed."""
        img = self.image_endpoint()
        v20 = self.video_endpoint("seedance2.0")
        v26 = self.video_endpoint("seedance2.6")
        brain = self.brain_endpoint()
        vision = self.vision_endpoint()
        speech = self.speech_endpoint()
        tts = self.tts_config()
        return {
            "platform": {
                "system": platform.system(),
                "machine": platform.machine(),
                "python": platform.python_version(),
            },
            "paths": {
                "repo_root": str(self.repo_root),
                "research_root": str(self.research_root),
                "output_root": str(self.output_root),
                "loaded_env_files": self.loaded_env_files,
            },
            "venvs": {
                "main": {"path": str(self.venv_main), "exists": self.venv_main.exists()},
                "tts": {"path": str(self.venv_tts), "exists": self.venv_tts.exists()},
                "cosyvoice": {"path": str(self.venv_cosyvoice), "exists": self.venv_cosyvoice.exists()},
            },
            "checkpoints": {
                "SenseVoiceSmall": (self.checkpoints_dir / "SenseVoiceSmall").exists(),
                "CosyVoice2-0.5B-fp16": (self.checkpoints_dir / "CosyVoice2-0.5B-fp16").exists(),
                "CosyVoice3-0.5B-fp16": (self.checkpoints_dir / "CosyVoice3-0.5B-fp16").exists(),
                "Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16": (
                    self.checkpoints_dir / "Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"
                ).exists(),
                "RealESRGAN.mlmodel": (self.image_models_dir / "coreml" / "RealESRGAN.mlmodel").exists(),
                "face_ssd": (self.image_models_dir / "deploy.prototxt").exists(),
            },
            "endpoints": {
                "image_seedream": {"ready": img.ready, "model": img.model, "base_url": img.base_url},
                "video_seedance2_6": {"ready": v26.ready, "model": v26.model, "base_url": v26.base_url},
                "video_seedance2_0": {"ready": v20.ready, "model": v20.model, "base_url": v20.base_url},
                "default_video_model": self.default_video_model_alias(),
                "brain_llm": {"ready": brain.ready, "model": brain.model, "base_url": brain.base_url},
                "vision": {"ready": vision.ready, "model": vision.model, "base_url": vision.base_url},
                "speech_analyze": {"ready": speech.ready, "model": speech.model, "base_url": speech.base_url},
                "tts_online": {"ready": tts.ready, "host": tts.host, "cluster": tts.cluster},
            },
        }
