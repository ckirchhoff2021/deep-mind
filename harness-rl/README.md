# Local Multi-Hop Agent-RL (`harness-rl`)

面向 Apple Silicon（32 GB 统一内存）设计的 **本地多跳 Search-Agent 强化学习** 实验框架，基于 HotpotQA + `Qwen3.5-4B-OptiQ-4bit` + `Qwen3-Embedding-0.6B-bf16` + MLX 原生 QLoRA。

## 核心特性

- **低并发防卡死**：全程严格单进程顺序执行（`nice -n 10`、`OMP_NUM_THREADS=2`、`faiss_threads=2`、MLX 缓存上限 2 GB + 步间主动清缓存与短暂冷却），确保 32 GB Mac 流畅运行。
- **局部 Mini-Wiki 检索沙盒**：分层抽样 500 Train / 100 Dev，汇总去重构建 ~5,852 篇本地 Wikipedia FAISS 索引（512 维 Matryoshka + 精确标题加权 + LRU Query 缓存）。
- **零漂移 Token-Masked 多轮 GRPO**：直接维护精确 `(tokens, loss_mask, old_logprobs)`，仅在 Assistant 生成位置切分 logits 计算 Softmax（省 ~3–4× 峰值显存），并复用 `disable_lora_scales` 实现零额外内存 Reference Policy KL。
- **全离线多维验证器 + 错误归因**：联合评估 `EM / Token-F1`、HotpotQA `supporting_facts` 证据召回、格式与重复查询效率，自动区分 **检索错误（Retrieval Error）** 与 **推理错误（Reasoning Error）**。
- **多轮 Co-Evolving Harness**：自适应课程采样（$p_t$）、失败感知 Rollout Guidance（$g_t$，评测严格关闭）与动态 Rubric 权重（$c_t$）。

## 快速运行命令

所有命令通过 `scripts/py.sh` 复用 `/Users/chenxiang/Downloads/Git/research-cli/.venv` 环境：

```bash
# 1. 运行单元测试
./scripts/py.sh -m pytest -v tests/test_agent_rl.py

# 2. 构建 500 Train / 100 Dev 与本地 Mini-Wiki FAISS 索引（仅需运行一次）
./scripts/py.sh -m agent_rl prepare --n-train 500 --n-dev 100 --embed-dim 512 --faiss-threads 2

# 3. 评测基线 B0（直接作答）/ B1（单轮 RAG）/ B2（零样本多轮 Agent）
./scripts/py.sh -m agent_rl eval --config configs/hotpot_smoke.yaml --mode b0_direct --limit 50 --out runs/eval_b0_direct.json
./scripts/py.sh -m agent_rl eval --config configs/hotpot_smoke.yaml --mode b1_rag    --limit 50 --out runs/eval_b1_rag.json
./scripts/py.sh -m agent_rl eval --config configs/hotpot_smoke.yaml --mode agent     --limit 50 --out runs/eval_b2_base_agent.json

# 4. 5 步快速冒烟训练（验证端到端梯度更新与显存占用）
./scripts/py.sh -m agent_rl train --config configs/hotpot_smoke.yaml

# 5. 正式对照消融实验（按需依次运行，避免同时跑多组）
./scripts/py.sh -m agent_rl train --config configs/hotpot_e1_vanilla_grpo.yaml
./scripts/py.sh -m agent_rl train --config configs/hotpot_e2_evidence_grpo.yaml
./scripts/py.sh -m agent_rl train --config configs/hotpot_e3_harness_rl.yaml

# 6. 评测训练后 LoRA Adapter 并生成对比表
./scripts/py.sh -m agent_rl eval --config configs/hotpot_e3_harness_rl.yaml --mode agent \
  --adapter runs/hotpot_e3_harness_rl/adapters/final --limit 50 --out runs/eval_e3_harness_rl.json

./scripts/py.sh -m agent_rl compare runs/eval_b0_direct.json runs/eval_b1_rag.json runs/eval_b2_base_agent.json runs/eval_e3_harness_rl.json
```
