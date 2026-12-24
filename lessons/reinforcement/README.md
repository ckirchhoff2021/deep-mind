# 强化学习完整课程：从基础概念到大模型对齐与推理

一套系统、深入浅出的强化学习（Reinforcement Learning）交互式课程，涵盖 **完整数学原理与逐项推导**、**10 个纯前端实时可视化交互实验台**，以及 **10 章独立可运行、CPU 数秒即可复现收敛的 Python 代码实现**。

## 课程结构（4 大篇 · 11 章）

| 篇章 | 章节 | 核心主题 | Python 代码 |
| :--- | :--- | :--- | :--- |
| **一、强化学习基石** | Ch 01 | 初识强化学习与多臂老虎机（$\varepsilon$-Greedy / UCB / Thompson） | `code/ch01_bandits.py` |
| | Ch 02 | 马尔可夫决策过程（MDP）与贝尔曼方程 | `code/ch02_mdp_bellman.py` |
| **二、传统表格算法** | Ch 03 | 动态规划：策略迭代与价值迭代 | `code/ch03_dp.py` |
| | Ch 04 | 无模型预测：蒙特卡洛（MC）与时序差分（TD） | `code/ch04_mc_td.py` |
| | Ch 05 | 无模型控制：SARSA vs Q-Learning（悬崖漫步） | `code/ch05_sarsa_qlearning.py` |
| **三、深度强化学习** | Ch 06 | 深度 Q 网络（DQN：经验回放、目标网络、Double/Dueling DQN） | `code/ch06_dqn.py` |
| | Ch 07 | 策略梯度与 Actor-Critic（REINFORCE、Baseline、GAE） | `code/ch07_pg_a2c.py` |
| | Ch 08 | 近端策略优化（PPO-Clip 6 大情形） | `code/ch08_ppo.py` |
| **四、大模型中的 RL** | Ch 09 | 大模型 PPO（RLHF 全链路、Token 级复合奖励与 Clipped Value） | `code/ch09_llm_ppo_rlhf.py` |
| | Ch 10 | DPO 与离线偏好优化家族（DPO / cDPO / RPO / SimPO） | `code/ch10_dpo_variants.py` |
| | Ch 11 | GRPO 与推理大模型（RLVR、Schulman $k_3$ KL 与 DAPO） | `code/ch11_grpo_rlvr.py` |

## 快速启动

### 1. 启动交互式 Web 课程与实时可视化实验台

```bash
cd web
npm install
npm run dev
```

打开终端输出的地址（默认 `http://localhost:5173`）即可开始交互式阅读与实验。所有 10 个可视化实验室均基于纯前端 TypeScript 引擎实时运行，无需额外启动后端。

### 2. 运行配套 Python 代码实现

支持两种运行方式（均已在 CPU 上全量验证通过，数秒至半分钟跑完收敛）：

**方式 A：直接使用已预装 PyTorch/NumPy 的 `research-cli` 运行环境（推荐，免重复安装）**

```bash
# 运行任意单章实验
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch01_bandits.py
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch05_sarsa_qlearning.py
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch09_rlhf_dpo.py
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/ch10_grpo_rlvr.py

# 一键运行并校验全部 10 章算法收敛指标
/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python code/run_all.py
```

**方式 B：使用当前仓库独立的 `uv` 环境**

```bash
uv sync
uv run python code/run_all.py
```
