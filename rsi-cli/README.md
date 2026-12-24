# RSI-CLI — Recursive Self-Improvement Framework

一个模块化、轻量依赖、具备安全护栏与防奖励劫持（Anti-Reward-Hacking）机制的 **Recursive Self-Improvement (RSI)** 命令行框架。

## 核心架构

```
                  ┌──────────────────────────────────────────┐
                  │         Meta-Optimizer (UCB1)            │
                  │  动态调整变异策略权重与元提示词（二阶改进）   │
                  └────────────────────┬─────────────────────┘
                                       ▼
┌─────────────────┐    ┌───────────────────────────┐    ┌───────────────────────┐
│ Evolutionary    │───▶│  Diagnostic Critic        │───▶│  Code Mutator         │
│ Archive (SQLite)│    │  仅分析 Train/Val 失败轨迹  │    │  Bugfix/Refactor/     │
│ 谱系 + Pareto    │◀───│  结合 Episodic Memory     │    │  Optimize/Crossover   │
└────────┬────────┘    └───────────────────────────┘    └───────────┬───────────┘
         │                                                          ▼
         │             ┌───────────────────────────┐    ┌───────────────────────┐
         │             │  Holdout Gatekeeper       │◀───│  SafetyGuard (AST)    │
         └─────────────│  防过拟合晋升 + 可选 HITL   │    │  + Subprocess Sandbox │
                       └───────────────────────────┘    └───────────────────────┘
```

### 六大核心子系统

1. **演化档案库 (`storage/archive.py`)**：基于 SQLite 持久化所有内容寻址的候选代码（Genome）、父子血缘树（Lineage）与多目标 **Pareto 前沿**（留出集得分 ↑、延迟 ↓、AST 复杂度 ↓），避免贪心搜索陷入局部最优。
2. **多切分沙箱评估与留出集守门员 (`evaluation/`)**：候选代码在隔离的独立子进程中受超时限制执行；严格区分 `train / val / holdout` 三组测试集，Critic 仅可见 `train/val`，只有通过 `holdout` 回归校验的候选才会被晋升为新一代 Incumbent。
3. **诊断批评器与情景记忆 (`engine/critic.py`, `storage/memory.py`)**：从失败用例、错误堆栈和延迟指标中归纳根因并形成结构化假设（Hypothesis），将每代成败教训写入持久化 `EpisodicMemory`，防止重复无效变异。
4. **递归元优化层 (`engine/meta.py`)**：通过 UCB1 多臂老虎机实时统计各类变异策略（`algorithmic_refactor`、`targeted_bugfix`、`efficiency_optimize`、`crossover`）的真实适应度增益，并在策略持续低效时自动改写元提示词约束，实现“改进自我改进策略”的二阶递归。
5. **安全护栏与预算控制 (`safety/guardrails.py`)**：
   - AST 静态安全审计（拦截危险导入、动态执行 `eval/exec`、底层 dunder 越权访问与代码体积超限）
   - 算力/调用/耗时/停滞早停预算控制（`BudgetTracker`）
   - 可选的人机协同审批闸门（`--hitl`）
6. **可插拔 LLM 后端 (`llm/providers.py`)**：内置 HTTP 客户端，支持直接复用 **research-cli 的 BRAIN API 配置**、**Gemini API**、**OpenAI 兼容接口（OpenAI / vLLM / Ollama）** 以及完全离线的 **MockHeuristicProvider**（用于本地端到端演示与 CI 验证）。

---

## 快速开始

离线演示无需 API Key（Python >= 3.11）；真实模型调用可复用本地 `research-cli` 环境：

```bash
# 1. 运行内置端到端离线演示（0/1 背包求解器从朴素贪心自主演化为稀疏状态精确 DP）
PYTHONPATH=src python3 -m rsi_cli demo .rsi_demo

# 2. 查看演化状态、Pareto 前沿与元优化器策略统计
PYTHONPATH=src python3 -m rsi_cli status .rsi_demo

# 3. 查看胜出解的完整演化谱系树
PYTHONPATH=src python3 -m rsi_cli lineage .rsi_demo
```

### 创建并运行你自己的 RSI 项目

默认 `research` provider 会读取相邻 checkout 的 `/Users/chenxiang/Downloads/Git/research-cli/.env`，优先复用 `OPTIMIZER_API_KEY`、`OPTIMIZER_API_URL` 和 `OPTIMIZER_MODEL_NAME`；未完整配置时回退到 `BRAIN_*`。已有 shell 环境变量优先，不会复制或打印密钥；也可通过 `--env-file` 或 `RSI_ENV_FILE` 指定其他配置文件。

```bash
# 使用 research-cli 的 Python 环境初始化项目（默认 provider=research）
PYTHONPATH=src /Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python -m rsi_cli init ./my_task

# 复用 BRAIN API 配置启动演化循环
PYTHONPATH=src /Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python -m rsi_cli run ./my_task --generations 10 --candidates 3

# 也可显式指定环境文件或切换到其他后端
PYTHONPATH=src /Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python -m rsi_cli run ./my_task --env-file /Users/chenxiang/Downloads/Git/research-cli/.env
PYTHONPATH=src python3 -m rsi_cli init ./offline_task --provider mock

# 如需每次晋升前人工审核代码 Diff：
PYTHONPATH=src /Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python -m rsi_cli run ./my_task --hitl

# 导出经过 Holdout 验证的最优代码与 Markdown/JSON 审计报告
PYTHONPATH=src /Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python -m rsi_cli export ./my_task -o ./my_task/export
```

---

## 自定义任务规范

- **`target_solver.py`**：包含入口函数 `def solve(problem: dict) -> Any:`（入口函数名可在 `rsi.config.json` 的 `entry_function` 字段修改）。
- **`benchmark.py`**：暴露两个函数：
  - `get_benchmark_cases() -> list[dict]`：返回包含 `id`、`split`（`"train" | "val" | "holdout"`）、`input`、`expected` 的用例列表。
  - `score_output(problem, output, expected, metadata) -> dict`：返回 `{"passed": bool, "score": float, "error": str, "details": dict}`。

## 运行测试

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
```
