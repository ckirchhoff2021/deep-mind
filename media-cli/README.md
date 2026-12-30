# media-cli

面向各类 AI Agent（Antigravity / Claude Code / Codex / OpenClaw / DeepAgents 等）的统一多媒体命令行工具与 stdio MCP Server。

- **零重复部署**：直接复用 `/Users/chenxiang/Downloads/Git/research-cli` 的隔离虚拟环境（`.venv` / `.venv-tts` / `.venv-cosyvoice`）、本地 Apple Silicon MLX 模型权重（`checkpoints/`）与 `.env` 凭据。
- **默认输出归档**：产物默认归档至本仓库 `outputs/<category>/`，所有命令均支持 `--output` / `--out-dir` 或环境变量 `MEDIA_CLI_OUTPUT_DIR` 覆盖。
- **Agent 友好契约**：支持 `--json`（可置于命令前或后）与 `MEDIA_CLI_JSON=1`，日志严格走 `stderr`，结构化 JSON 走 `stdout`，支持视频异步提交/轮询与标准化退出码。
- **内置 MCP Server**：`media-cli mcp` 提供零额外依赖的 stdio JSON-RPC 2.0 MCP 服务，开箱接入任意 MCP 客户端。

## 架构与执行流程

media-cli 采用「bash 引导脚本 + Python 应用包」的两层结构，核心复用 research-cli 的隔离虚拟环境，避免重复安装 GB 级 ML 依赖。

### 执行链路

```
用户输入 media-cli
    ↓
shell 从 PATH 查找，命中 ~/.local/bin/media-cli（符号链接）
    ↓
符号链接 → bin/media-cli（bash 启动脚本）
    ↓
脚本解析自身路径，定位仓库根目录
    ↓
使用 research-cli/.venv/bin/python（可通过环境变量覆盖）
    ↓
清除调用方 venv 污染，设置 PYTHONPATH 指向本仓库 src/
    ↓
exec python -m media_cli "$@"
    ↓
src/media_cli/__main__.py → cli.py:main() → argparse 分发到各子命令
    ↓
调用图像/视频/音频/短剧等子模块
    ↓
需要本地 ML 推理（STT/CosyVoice）时，通过 core/runtime.py 以子进程方式
调用 workers/*.py，分别运行在 .venv-tts / .venv-cosyvoice 隔离环境中
```

### 为什么不打 wheel？

media-cli 强依赖 research-cli 的三个独立虚拟环境（main / tts / cosyvoice），它们持有不同版本的 torch/mlx/transformers，无法合并到单一 wheel 中。直接复用现有环境可以：
- 零额外安装开销，clone 即可用
- 共享 research-cli 的 checkpoints、.env 凭据和常驻服务
- 开发迭代时改代码立即生效，无需重新打包安装

`pyproject.toml` 中仍保留了标准的 `[project.scripts]` 入口配置，未来如需分发可直接 `pip install` 使用。

## 快速开始

### 1. 环境自检

```bash
./bin/media-cli doctor --json
./bin/media-cli capabilities --json
```

### 2. 可选：全局命令软链

将 media-cli 暴露到 PATH，可在任意目录下直接调用：

```bash
mkdir -p ~/.local/bin
ln -sf /Users/chenxiang/Downloads/Git/deep-mind/media-cli/bin/media-cli ~/.local/bin/media-cli
```

之后在终端执行 `which media-cli` 应输出 `~/.local/bin/media-cli`，确认软链指向 `bin/media-cli`。

## 核心能力速查

| 领域 | 命令前缀 | 关键能力 |
|---|---|---|
| **图像** | `media-cli image` | `generate`（Seedream 5.0 文生图/图生图/多图融合）、`edit`（点选/框选交互编辑）、`inpaint`（局部裁块重绘/物体移除）、`transfer`（风格/特征迁移 + 视觉读图）、`batch`（30 风格 + 预设批量）、`decompose`（图层拆分）、`polish`（零裁剪人像精修）、`superres`（CoreML Real-ESRGAN 4x 超分）、`describe`、`resize`、`contact-sheet` |
| **视频** | `media-cli video` | `generate`（**默认 Seedance 2.6**，可 `--model seedance2.0` 切换；支持首尾帧/多参考图/参考视频/参考音频/`--no-wait` 异步）、`status`、`wait`、`batch`（`make`/`fill`/`scenes`）、`poster-video`、`concat` |
| **短剧** | `media-cli drama` | `new`（创意→剧本+原生音色/音效与衔接设计+角色CG定妆照）、`gen`（Seedance 原生音频 + 剧情驱动尾帧传递 + 可选逐镜实时质检与自动重做）、`review`（剧本/定妆照/单镜音画STT/相邻分镜 1×4 衔接流畅度评审）、`redo`（单镜/角色反馈重做）、`compose`（响度均衡 + 评审自适应转场 + 可选 BGM 成片）、`run`、`list`、`status` |
| **音频** | `media-cli audio` | `tts`（火山在线长文本分句合成）、`voices`（音色检索）、`clone`（本地 Apple MLX CosyVoice3/2 声音复刻，缺省 `--ref-text` 自动调用 SenseVoice 识别）、`convert`（声音转换）、`design`（本地 Qwen3-TTS 音色设计）、`profile`（复用克隆音色库）、`stt`（本地 SenseVoiceSmall 极速转写）、`analyze`（云端多模态音频理解）、`bgm`（程序化 BGM） |
| **常驻服务** | `media-cli service` | `status` / `start` / `stop`（复用 `research-cli` 常驻 STT `:8101` 与 CosyVoice `:8102`，避免重复冷启动） |
| **MCP** | `media-cli mcp` | stdio JSON-RPC 2.0 MCP Server（暴露 31 个多媒体工具） |

## 常用示例

```bash
# 图像生成与风格迁移
media-cli image generate --prompt "水墨国风高山云海，日出金光" --size 2K --json
media-cli image transfer --target photo.jpg --ref oil_painting.jpg --mode style --strength 80 --describe --json

# 视频生成（默认 Seedance 2.6；可切换 Seedance 2.0）
media-cli video generate --prompt "航拍雪山列车穿过云海" --ratio 16:9 --duration 8 --no-wait --json
media-cli video generate --model seedance2.0 --prompt "微风拂过稻田" --first-frame field.jpg --json
media-cli video status <task_id> --download --json

# 短剧创作（默认开启 Seedance 2.6 原生音频 + 逐镜质检/衔接评审与自动修复；可用 --no-review 关闭）
media-cli drama new "茶馆里两位隐世高手以棋代剑" --shots 5 --style gufeng --art-style ink --json
media-cli drama gen <project_id> --json
media-cli drama review <project_id> --scope transitions --json
media-cli drama compose <project_id> --auto-bgm --json

# 音频合成与声音复刻
media-cli audio tts --text "欢迎使用 media-cli" --json
media-cli audio clone --text "复刻这段音色说一句新台词" --ref-audio ref.wav --model cosyvoice3 --json
media-cli audio stt --audio ref.wav --json
```

## MCP 客户端接入配置

在任意支持 stdio MCP 的客户端（Claude Desktop / Claude Code / Cursor / Antigravity 等）中添加：

```json
{
  "mcpServers": {
    "media-cli": {
      "command": "/Users/chenxiang/Downloads/Git/deep-mind/media-cli/bin/media-cli",
      "args": ["mcp"]
    }
  }
}
```

## 环境变量覆盖

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `MEDIA_CLI_RESEARCH_ROOT` | `/Users/chenxiang/Downloads/Git/research-cli` | 复用的 `research-cli` 路径 |
| `MEDIA_CLI_ENV_FILE` | `<RESEARCH_ROOT>/.env` | 指定 `.env` 文件路径 |
| `MEDIA_CLI_OUTPUT_DIR` | `<MEDIA_CLI_ROOT>/outputs` | 自定义默认产物归档目录 |
| `MEDIA_CLI_VIDEO_MODEL` | `seedance2.6` | 默认视频模型（可设为 `seedance2.0`） |
| `MEDIA_CLI_JSON` | `0` | 设为 `1` 全局默认输出 JSON |

## 运行测试

```bash
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/pytest -v
```
