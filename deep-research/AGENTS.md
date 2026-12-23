# AGENTS.md

本仓库（`deep-research`）只存放深度调研报告产物（`docs/*.html`），**Python 环境、API 配置（`.env`）、工具与核心 Skills 统一复用兄弟仓库 `research-cli`**，不要在本仓库重复创建虚拟环境、安装依赖或复制 `.env`。

## 1. 关键环境配置（复用 `research-cli`）

| 项目 | 路径 | 说明 |
| --- | --- | --- |
| 主 Python 环境 | `/Users/chenxiang/Downloads/Git/research-cli/.venv` | Python 3.15.2，运行调研脚本、`md2html`、爬虫与常规工具（用 `.venv/bin/python` 调用） |
| 本地推理/向量环境 | `/Users/chenxiang/Downloads/Git/research-cli/.venv-optiq` | 仅在调用本地 Qwen3.5 MLX / Embedding 服务时使用；**严禁与 `.venv` 混装依赖** |
| 环境变量与 API Key | `/Users/chenxiang/Downloads/Git/research-cli/.env` | 仅按路径加载使用，**严禁复制明文密钥、打印值或提交到 Git** |
| 复用 Skills 目录 | `/Users/chenxiang/Downloads/Git/research-cli/skills` | `tech-reports-skills/` 为合集目录，引用时必须指向其子目录 |
| 复用工具脚本 | `/Users/chenxiang/Downloads/Git/research-cli/tools` | 含 `web_search.py`（Tavily 检索与网页转 Markdown） |
| **本仓库报告输出目录** | `/Users/chenxiang/Downloads/Git/deep-research/docs` | 新建/更新的最终 HTML 调研报告统一归档到此处（而非 `research-cli/outputs`） |

> 若当前会话启用了沙箱，读取或执行 `/Users/chenxiang/Downloads/Git/research-cli` 下的环境与脚本时可能需要用户授权访问该目录。

## 2. `.env` 加载方式与关键变量名

`research-cli/tools/web_search.py` 等脚本默认调用无参 `load_dotenv()`，在 `deep-research` 目录下直接运行不会自动读取兄弟仓库的 `.env`。请显式指定路径：

- **Python 中加载**：
  ```python
  from dotenv import load_dotenv
  load_dotenv("/Users/chenxiang/Downloads/Git/research-cli/.env")
  ```
- **Shell 中临时加载（当前命令作用域）**：
  ```bash
  set -a && source /Users/chenxiang/Downloads/Git/research-cli/.env && set +a
  ```

已配置且与调研相关的变量名（**仅列键名，勿在对话、文档或代码中暴露值**）：

- **通用 / 分级 LLM**：`BRAIN_API_KEY`、`BRAIN_API_URL`、`BRAIN_MODEL_NAME`；`LITE_*`、`SMALL_*`、`OPTIMIZER_*`、`VISION_*`；火山方舟 `ARK_API_KEY`、`ARK_BASE_URL`
- **检索与外部数据源**：`TAVILY_API_KEY`、`GITHUB_TOKEN`、`DASHSCOPE_API_KEY`、`BJEV_KEY`
- **向量与 Embedding**：`EMBED_BASE_URL`、`EMBED_MODEL`
- **多模态（按需）**：`IMAGE_GEN_BASE_URL`、`IMAGE_GEN_API_KEY`、`IMAGE_GEN_MODEL`
- **知乎 CLI（单独授权）**：使用知乎开放平台 CLI 的凭据机制（或环境变量 `ZHIHU_ACCESS_SECRET`），具体见 `zhihu` Skill 文档

## 3. 关键复用 Skills 路由

使用前先读取对应目录下的 `SKILL.md`。以下均为 `/Users/chenxiang/Downloads/Git/research-cli/skills/` 下的相对路径：

### 调研与报告编写（核心）
- `tech-reports-skills/tech-research-report`：完整技术调研工作流（检索 → 交叉验证 → MD/HTML → SVG 架构图 → 渲染验证），含 `scripts/md2html.py`
- `tech-reports-skills/tech-report-writing`：技术/调研报告写作（知乎检索 + 交叉验证 + MD/HTML 双格式 + 架构图）
- `tech-reports-skills/architecture-design-doc`：系统架构方案文档（代码库 grounding + 场景驱动 + Mermaid）

### 图表与渲染校验
- `tech-reports-skills/architecture-diagram`：深色主题 SVG 架构/基础设施图（HTML）
- `tech-reports-skills/svg-diagram-verification`：基于 DOM 几何校验 SVG 图表（防文字重叠、越界）

### 检索、采集与召回
- `tech-reports-skills/zhihu`：知乎开放平台检索、热榜、知乎直答与知识库 RAG（优先返回原始来源）
- `web-crawler`：单页抓取、同域深度爬取、话题资料采集（`scripts/crawler.py`）
- `semantic-retrieval`：文本语义相似度计算与候选文档召回（`scripts/retrieve.py`）

### 排版转换与本地展示
- `markdown-to-html`：将 Markdown 转为单文件美观 HTML（内置多种主题，无需 API Key）
- `outputs-dashboard`：为 `docs/` 等目录启动离线可视化画廊

### 可选能力
- `qwen35-mlx-local`：Apple Silicon 本地 Qwen3.5 / Embedding 服务（需使用 `.venv-optiq`）
- `image-generator`：仅在报告确实需要插图时按需调用

## 4. 报告产物与协作约束

- **报告规范**：详尽目录、命名、单文件离线 HTML（默认不引入外部 CDN）、亮/暗色主题、`@media print`、来源引用与校验步骤见 [README.md](./README.md)。
- **输出位置**：最终调研报告统一输出到 `docs/<主题>.html`；中间草稿、缓存或抓取数据不要直接提交进 `docs/`。
- **改动边界**：
  - `docs/*.html` 单文件体积较大（30KB–185KB），修改时尽量做精准局部编辑。
  - 未经用户要求，不要合并/删除现有报告（如 `docs/harness-rl.html` 与 `docs/Harness-RL技术方向调研.html` 并存），不要在 `deep-research` 内创建 `.venv`、`.env` 或软链副本。
  - 不要修改或提交 `.DS_Store`，提交前执行 `git status` 和 `git diff --stat`。
- **调用 Python 验证示例**：
  ```bash
  /Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python -c "import dotenv; print('ready')"
  ```
