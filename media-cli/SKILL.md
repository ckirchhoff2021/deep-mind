---
name: media-cli
description: Unified multimedia CLI & MCP tool for AI agents. Supports image generation/editing/inpainting/style & feature transfer/layer decomposition/portrait polish/4x super-resolution (Seedream 5.0 + CoreML), video generation with Seedance 2.6 (default) and Seedance 2.0, short drama creation, online TTS, local Apple MLX voice cloning & conversion (CosyVoice3/2), voice design (Qwen3-TTS), fast local ASR (SenseVoiceSmall), cloud audio understanding, and procedural BGM.
---

# media-cli Agent Skill Guide

Always pass `--json` when calling `media-cli` from an AI Agent. All progress logs go to `stderr`; `stdout` contains a single structured JSON envelope:

```json
{
  "ok": true,
  "command": "...",
  "model": "...",
  "task_id": "...",
  "artifacts": [{"type": "image|video|audio|file", "path": "/abs/path", "url": "..."}],
  "data": {},
  "elapsed_sec": 4.2,
  "error": null
}
```

## Executable Path

```bash
/Users/chenxiang/Downloads/Git/deep-mind/media-cli/bin/media-cli
# (or `media-cli` if symlinked into PATH)
```

All outputs default to `/Users/chenxiang/Downloads/Git/deep-mind/media-cli/outputs/<category>/` unless `--output` / `--out-dir` is provided.

## Quick Self-Discovery

```bash
media-cli doctor --json
media-cli capabilities --json
```

## Image Capabilities (`media-cli image`)

- **Text-to-image / img2img / multi-image fusion**:
  ```bash
  media-cli image generate --prompt "宫崎骏风格海边小镇" --size 2K --json
  media-cli image generate --prompt "融合人物与风衣" --image a.jpg --image b.jpg --size 2K --json
  ```
- **Interactive coordinate / bbox editing**:
  ```bash
  media-cli image edit --image photo.jpg --bbox 120 180 640 760 --action "区域替换成花园" --json
  media-cli image edit --image photo.jpg --point 520 460 --action "位置换成皇冠" --json
  ```
- **Local tile inpainting / object removal** (empty `--prompt` removes object):
  ```bash
  media-cli image inpaint --image photo.jpg --box 0.2,0.3,0.4,0.4 --prompt "替换成木桌" --json
  ```
- **Controllable style / feature transfer**:
  ```bash
  media-cli image transfer --target base.jpg --ref style.jpg --mode style --strength 80 --describe --json
  media-cli image transfer --target scene.jpg --ref outfit.jpg --mode feature --strength 75 --json
  ```
- **Layer decomposition (Seedream 5.0)**:
  ```bash
  media-cli image decompose --image poster.png --prompt "拆出主体、文字和背景" --json
  ```
- **Zero-crop portrait polish & deterministic 4x superres**:
  ```bash
  media-cli image polish --image face.jpg --mode beautify --json
  media-cli image superres --image blurry.jpg --json
  ```
- **Batch style packs & presets** (`aging-pixar`, `id-photo`, `business-attire`, `ceo-poster`):
  ```bash
  media-cli image batch --refs-dir ./refs --preset aging-pixar --dry-run --json
  ```

## Video Capabilities (`media-cli video`)

Default model is **`seedance2.6`** (use `--resolution 720p` or `1080p`; `480p` is only for `seedance2.0`); switch to **`seedance2.0`** anytime via `--model seedance2.0`.

- **Async submit (recommended for long-running Agent workflows) + status poll**:
  ```bash
  media-cli video generate --prompt "赛博朋克雨夜航拍" --ratio 16:9 --duration 8 --resolution 1080p --no-wait --json
  media-cli video status <task_id> --download --json
  media-cli video wait <task_id> --json
  ```
- **Switch to Seedance 2.0**:
  ```bash
  media-cli video generate --model seedance2.0 --prompt "..." --first-frame start.jpg --last-frame end.jpg --json
  ```
- **Concatenate clips**:
  ```bash
  media-cli video concat --clips-dir ./clips --title "短片合集" --cards --output final.mp4 --json
  ```

## Short Drama Pipeline (`media-cli drama`)

Short drama uses **Seedance native audio** (`generate_audio=True` with voice timbre + dialogue + ambient SFX prompts) instead of external TTS, plot-driven tail-frame continuity (only when `transition_from_prev == "continuous"` and `use_prev_tail_frame == true`), and **built-in multi-stage review & auto-fix enabled by default** on `drama gen` and `drama run` (pass `--no-review` / `--no-auto-fix` to disable).

```bash
# Step-by-step (inline per-shot & transition review + auto-fix are ON by default)
media-cli drama new "雨夜茶馆里两位退休侠客的最后一次对弈" --shots 6 --style gufeng --art-style 3d_cartoon --model seedance2.6 --json
media-cli drama gen <project_id> --json
media-cli drama review <project_id> --scope transitions --json
media-cli drama compose <project_id> --auto-bgm --json

# Redo single shot or character portrait with feedback
media-cli drama redo <project_id> --shot 3 --feedback "镜头更靠近人物表情" --json

# One-shot full pipeline (portrait + shot + transition review & auto-fix ON by default)
media-cli drama run "赛博都市外卖员捡到一颗会说话的记忆芯片" --style kehuan --art-style anime --json
```

## Audio, Voice Cloning & STT (`media-cli audio`)

- **Online Volcano TTS** (auto-chunks long text):
  ```bash
  media-cli audio voices --query 男声 --json
  media-cli audio tts --text "欢迎使用多媒体命令行工具" --voice zh_male_shenyeboke_moon_bigtts --json
  ```
- **Zero-shot Voice Cloning (Local Apple MLX CosyVoice3 / CosyVoice2)**:
  - If `--ref-text` is omitted, `media-cli` automatically transcribes `--ref-audio` using local SenseVoiceSmall!
  - Start resident service (`media-cli service start tts`) for instant repeated cloning without cold start.
  ```bash
  media-cli audio clone --text "你好，这是复刻后的音色" --ref-audio ref.wav --model cosyvoice3 --json
  media-cli audio profile add --name my_voice --ref-audio ref.wav --json
  media-cli audio clone --text "使用已保存音色" --voice-profile my_voice --json
  ```
- **Voice Conversion & Qwen3-TTS Voice Design**:
  ```bash
  media-cli audio convert --source-audio src.wav --ref-audio target_speaker.wav --json
  media-cli audio design --text "夜深了，听一段轻柔的故事" --instruct "低沉温暖、语速舒缓的深夜电台男声" --json
  ```
- **Local Fast ASR (SenseVoiceSmall) & Cloud Audio Understanding**:
  ```bash
  media-cli audio stt --audio sample.mp3 --json
  media-cli audio analyze --audio sample.mp3 --prompt "分析背景音乐与音质" --json
  ```

## Exit Codes

- `0`: Success
- `2`: Invalid arguments or missing `.env` config
- `3`: Upstream API error or content policy violation (`error.code == "POLICY_VIOLATION"`)
- `4`: Task timeout (resume video tasks via `media-cli video wait <task_id>`)
- `5`: Local runtime / checkpoint / Metal GPU unavailable
