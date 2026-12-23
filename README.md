# deep-mind

AI Native 工具集，包含两个相互独立、可单独使用的子项目：

| 子项目 | 定位 | 入口 |
|---|---|---|
| [`media-cli`](./media-cli) | 面向 AI Agent 的统一多媒体命令行工具与 stdio MCP Server（图像 / 视频 / 短剧 / 音频） | `media-cli` |
| [`multi-agents`](./multi-agents) | 多 Agent 协作与交叉验证工作台（双运行时 + 隔离沙箱 + Web 工作台） | `bash run.sh` |

## 目录结构

```
deep-mind/
├── media-cli/       # 多媒体 CLI + MCP（Seedream / Seedance / CosyVoice / SenseVoice …）
└── multi-agents/    # 多 Agent 讨论、交叉验证、隔离运行环境、Web 工作台
```

## media-cli

一个命令行即可打通图像、视频、短剧、音频四类生成能力，并内置 stdio MCP Server 供任意 Agent 接入：

- **图像**：Seedream 5.0 文生图 / 图生图 / 多图融合、交互编辑、局部重绘、风格迁移、30 风格批量、图层拆分、人像精修、4x 超分
- **视频**：Seedance 2.6（默认）/ 2.0 文生视频、异步提交轮询、批量生成、海报转视频、拼接
- **短剧**：一条龙流水线——LLM 剧本 + 角色立绘 → 多角色配音 → 分镜视频 → xfade 成片
- **音频**：火山在线 TTS、本地 CosyVoice2/3 声音复刻、Qwen3-TTS 音色设计、SenseVoiceSmall 转写、音频理解、程序化 BGM

详见 [`media-cli/README.md`](./media-cli/README.md)。

## multi-agents

多 Agent 协作工作台，核心是「讨论 + 实证优先的交叉验证」：

- **多模式协作**：`propose_verify`（提案→质询→核验→修订→门禁收敛）、`roundtable_debate`（圆桌辩论）、`free_chat`（点名群聊）、DeepAgents 总控委派，全程支持人类插话
- **双运行时引擎**：`openai.AsyncOpenAI` 原生异步 与 `DeepAgents`，支持同场混排
- **隔离沙箱**：每 Agent 独立 workspace / 内存，路径越界与符号链接逃逸拦截，三级权限
- **技能库接入**：自动扫描内置 / research-cli / 外部 Git 仓库技能，自定义工具走静态 AST 审核
- **持久化**：SQLite 主存储 + JSON 快照，Web 工作台（FastAPI + 前端）

详见 [`multi-agents/README.md`](./multi-agents/README.md)。

## 依赖说明

两个子项目都**复用本地 `research-cli` 的运行环境**：

- 隔离虚拟环境：`.venv`（主）/ `.venv-tts`（STT）/ `.venv-cosyvoice`（声音克隆）
- 模型权重：本地 Apple Silicon MLX `checkpoints/`
- 凭据：`research-cli/.env`（火山方舟 / TTS / LLM 等 API Key）

因此这两个项目**不是独立可 pip 安装的包**，而是作为 research-cli 生态的配套工具，clone 后直接运行。相关路径可通过环境变量覆盖（见各子项目 README）。

## License

MIT
