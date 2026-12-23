# Multi-Agent 协作与交叉验证系统 (`multi-agents`)

一个支持 **多 Agent 相互讨论、实证优先交叉验证、独立隔离运行环境、公共技能库展示、外部支持库接入** 以及 **双运行时引擎（`openai.AsyncOpenAI` 原生异步 + `DeepAgents`）** 的多 Agent 协作工作台。

默认直接复用 `/Users/chenxiang/Downloads/Git/research-cli` 的 `.venv` 虚拟环境、`.env` 分级 API 配置（`BRAIN_*` / `LITE_*` / `SMALL_*` / `VISION_*` / `TAVILY_API_KEY`）以及 `skills/` 公共技能库。

---

## 核心特性

- **多模式讨论与交叉验证闭环**：
  - `propose_verify`：提案/实现 → 并发质询与实证核验 → 修订 → `PASS` / `NEEDS_REVISION` / `DISPUTE` 门禁收敛 → 主持人汇总。
  - `roundtable_debate`：多视角圆桌讨论、互相质疑辩论与共识提炼。
  - `free_chat`：自由 `@agent_id` 点名协作群聊。
  - `deepagents_supervisor`：基于 DeepAgents 原生 `Supervisor + SubAgents` 的总控委派模式。
  - **Human-in-the-loop**：人类随时在讨论室插话、`@指定角色`、中止或继续推进讨论。
- **可插拔双运行时引擎（支持同场混排）**：
  - `native_openai`：基于 `openai.AsyncOpenAI` 的轻量异步 ReAct 工具循环 + 实时流式 SSE 推送。
  - `deepagents`：每个 Agent 独立封装为 `create_deep_agent` + `LocalShellBackend` + `langgraph-checkpoint-sqlite`。
  - 支持会话级一键切换，也支持在同一讨论室中为不同角色分别指定 `native_openai` 与 `deepagents`。
- **单 Agent 独立沙箱运行环境**：
  - 每会话下为每个参会 Agent 分配独立 `data/sessions/<session_id>/agents/<agent_id>/{workspace,scratch,memory}`。
  - 严格路径越界与符号链接逃逸拦截、三级权限（`readonly` / `workspace_rw` / `shell_exec`）、可按角色绑定不同 Python 解释器（自动识别 `research-cli/.venv*`）。
  - 配套受控共享黑板与产物交换区（`publish_artifact` / `copy_artifact`），支持验证官将提案者的代码复制到**自己的独立沙箱**重跑复现。
- **公共技能库与外部支持库接入**：
  - 自动递归扫描内置 `skills/`、`research-cli/skills/`（兼容 `tech-reports-skills/` 等嵌套子技能目录）及用户接入的**本地目录 / 远程 Git 仓库**。
  - Web 端支持全文检索、按来源筛选、`SKILL.md` 与附属脚本源码预览、在线新建/编辑本地技能。
  - 外部支持库中的自定义 Python 工具采用 **静态 AST 扫描**（扫描期零代码执行），默认进入“待人工审核”队列，批准后才可挂载给 Agent 执行。
- **双模式本地持久化（SQLite / 纯 JSON）**：
  - 默认 SQLite 主存储（`data/multi_agents.db`）+ 自动同步导出每会话 `session.json` 与 `discussion_report.md` 快照。
  - 可通过 `--storage json` 或 `MAS_STORAGE_BACKEND=json` 切换为纯 JSON 文件目录存储。

---

## 架构与执行流程

multi-agents 采用「bash 引导脚本 + Python 应用包」的两层结构，默认复用 research-cli 的虚拟环境，避免重复安装依赖。命令行入口名为 `mas`（multi-agents 的缩写）。

### 执行链路

```
用户输入 mas
    ↓
shell 从 PATH 查找，命中 ~/.local/bin/mas（bash 启动脚本）
    ↓
脚本内容：exec "/path/to/multi-agents/run.sh" "$@"
    ↓
run.sh 解析项目根目录，按优先级查找 Python 解释器：
  1. multi-agents/.venv/bin/python（自有 venv，如存在）
  2. research-cli/.venv/bin/python（默认复用）
  3. 系统 python3（兜底）
    ↓
设置 PYTHONPATH=src/ 与 RESEARCH_CLI_ROOT 环境变量
    ↓
无参数时默认启动 Web 服务：python -m multi_agents.cli serve --host 127.0.0.1 --port 8765
有参数时：exec python -m multi_agents.cli "$@"
    ↓
进入 src/multi_agents/cli.py 的 main() → argparse 分发到各子命令
    ↓
serve  → 启动 FastAPI + Web 前端（端口 8765）
auto   → 自治长任务调度器（里程碑拆解 + 交叉验证）
catalog→ 汇总技能/工具/知识库统一能力清单
kb     → 外部知识库管理
repl   → 交互式终端
```

### 为什么不用 wheel 安装？

与 media-cli 同理：
- 默认复用 research-cli 的 `.venv` 和 `.env` 凭据，零额外安装即可运行
- 开发迭代时改代码立即生效，无需重新打包
- 自有依赖（FastAPI、DeepAgents、LangChain 等）直接安装在 research-cli 的 venv 中共享使用
- `pyproject.toml` 中保留了 `[project.scripts] mas = "multi_agents.cli:main"` 标准入口，未来如需分发可直接 `pip install`

### 安装全局命令

通过 `bash scripts/install_cli.sh` 安装后，会在 `~/.local/bin/mas` 生成一个指向 `run.sh` 的 bash 包装脚本。安装后可通过 `which mas` 验证，应输出 `~/.local/bin/mas`。

---

## 快速启动

### 1. 启动 Web 工作台与 FastAPI 服务

```bash
bash run.sh
# 或指定端口 / 默认运行时 / 存储引擎：
bash run.sh serve --host 127.0.0.1 --port 8765 --runtime native_openai
bash run.sh --storage json serve --port 8765
```

打开浏览器访问：**http://127.0.0.1:8765**

### 2. 自治长任务 CLI (`mas`)、外接知识库与统一能力清单

安装全局 `mas` 命令（也可直接用仓库内 `bash run.sh`）：

```bash
bash scripts/install_cli.sh
```

常用命令：

```bash
# 刷新并查看单一统一能力清单文件（汇总全部技能 + 工具 + 外接知识库，方便查阅和组装角色）
mas catalog
# 文件路径：configs/capabilities_catalog.yaml

# 查看与检索已接入的外部知识库（默认已挂载 /Users/chenxiang/Downloads/Git/deep-research）
mas kb
mas kb --search "AgentFramework"
mas kb --add-name "个人笔记库" --add-path "/path/to/my-notes"

# 无人值守持续执行复杂任务（自动拆解里程碑 + 动态设计阶段角色 + 实证交叉验证 + hybrid 双运行时）
mas auto --goal-file examples/autonomous_demo/goal.md \
  --roles-file examples/autonomous_demo/roles.yaml \
  --runtime hybrid \
  --output-dir ./outputs/demo_scheduler \
  --max-cycles 20

# 随时 Ctrl+C 优雅保存断点，然后从中断里程碑无损续跑：
mas resume <session_id>

# 进入交互式长任务终端（内置 /plan /roles /add-role /save-role /steer /kb /catalog /apply）
mas repl --workdir . --runtime hybrid

# 查看全部历史会话与里程碑进度
mas sessions
mas inspect <session_id>
```

更多开箱即用的完整示例参见 [examples/autonomous_demo/README.md](examples/autonomous_demo/README.md)。

### 3. 运行离线自动化测试

```bash
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/pytest -v
```
