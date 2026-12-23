# deep-mind

AI Native 工具集，包含三个相互独立、可单独使用的子项目：

| 子项目 | 定位 | 入口 |
|---|---|---|
| [`media-cli`](./media-cli) | 面向 AI Agent 的统一多媒体命令行工具与 stdio MCP Server（图像 / 视频 / 短剧 / 音频） | `media-cli` |
| [`multi-agents`](./multi-agents) | 多 Agent 协作与交叉验证工作台（双运行时 + 隔离沙箱 + Web 工作台） | `bash run.sh` |
| [`deep-research`](./deep-research) | 深度技术调研报告归档 + 本地 AI 阅读器 | `bash run_reader.sh` |

## 目录结构

```
deep-mind/
├── media-cli/       # 多媒体 CLI + MCP（Seedream / Seedance / CosyVoice / SenseVoice …）
├── multi-agents/    # 多 Agent 讨论、交叉验证、隔离运行环境、Web 工作台
└── deep-research/   # 中文技术调研报告归档（docs/*.html）+ 本地 AI 阅读器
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

## deep-research

深度技术调研报告归档项目：纯静态单文件 HTML 存放高质量中文技术调研报告（单文件离线、含暗色模式 / SVG 图表 / 参考文献），并配套一个本地 AI 阅读器（FastAPI 后端 + 原生三栏前端 + 同源 iframe 划词高亮）。阅读器与报告均复用 `research-cli/.venv` 与 `.env`。

### 调研报告（点击「预览」在线渲染）

#### 训练 / 基础设施

| 报告 | 预览 |
|---|---|
| 大模型预训练与继续预训练技术深度调研报告 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/%E9%A2%84%E8%AE%AD%E7%BB%83.html) |
| 大模型后训练技术深度调研报告（2025—2026） | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/PostTraining.html) |
| 大模型强化学习算法全景调研：从偏好对齐、可验证推理到智能体演进 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/%E5%BC%BA%E5%8C%96%E5%AD%A6%E4%B9%A0.html) |
| 大模型蒸馏技术全景深度调研：范式演进、理论边界、工程实践与安全治理 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/%E5%A4%A7%E6%A8%A1%E5%9E%8B%E8%92%B8%E9%A6%8F.html) |
| 大语言模型量化技术方案全景深度调研：从底层机理、算法演进到软硬件协同落地 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/Quantize.html) |
| 大模型推理加速技术方案全景调研报告 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/FastInference.html) |

#### 前沿架构 / 范式

| 报告 | 预览 |
|---|---|
| 2025–2026 大模型前沿研究全景：从「规模扩张」迈向「验证、交互与架构重构」 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/%E5%A4%A7%E6%A8%A1%E5%9E%8B%E5%89%8D%E6%B2%BF%E6%8A%80%E6%9C%AF.html) |
| 多模态大模型预训练与后训练技术方案深度调研（2025–2026） | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/mllm.html) |
| JEPA 深度技术调研：从表征预测范式到世界模型落地（截至 2026 年末） | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/JEPA.html) |
| System One 模型与 Jev 深度技术调研：架构演进、算法原理与工程实现 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/Jev.html) |
| 时序基础模型（TSFM）全景调研：模型架构、训练范式与产业落地边界 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/timeseries.html) |

#### Agent / RL 系统

| 报告 | 预览 |
|---|---|
| Agent 系统架构演进与主流 Harness Agent 技术方案调研报告（2026 年 12 月） | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/AgentFramework.html) |
| Harness-RL 技术全景深度调研（扩展版） | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/harness-rl.html) |
| Harness-RL 技术全景深度调研（精简版） | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/Harness-RL%E6%8A%80%E6%9C%AF%E6%96%B9%E5%90%91%E8%B0%83%E7%A0%94.html) |
| RSI 深度技术调研报告：递归自我改进、量化金融 RSI 及跨领域技术谱系全景 | [预览](https://htmlpreview.github.io/?https://github.com/ckirchhoff2021/deep-mind/blob/main/deep-research/docs/RSI.html) |

详见 [`deep-research/README.md`](./deep-research/README.md)（含每份报告的特点说明与新增报告规范）。

## 依赖说明

三个子项目都**复用本地 `research-cli` 的运行环境**：

- 隔离虚拟环境：`.venv`（主）/ `.venv-tts`（STT）/ `.venv-cosyvoice`（声音克隆）
- 模型权重：本地 Apple Silicon MLX `checkpoints/`
- 凭据：`research-cli/.env`（火山方舟 / TTS / LLM 等 API Key）

因此这三个项目**不是独立可 pip 安装的包**，而是作为 research-cli 生态的配套工具，clone 后直接运行。相关路径可通过环境变量覆盖（见各子项目 README）。

## License

MIT
