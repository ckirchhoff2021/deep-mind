---
name: cross-verification
description: 多 Agent 交叉验证标准作业程序（SOP），指导验证官与复核员优先采集实证再给出 PASS / NEEDS_REVISION / DISPUTE 判定。
tags:
  - verification
  - qa
  - multi-agent
category: governance
---

# Cross-Verification SOP（交叉验证标准流程）

当你需要对其他 Agent 的方案、结论、数据或代码产物进行交叉验证时，遵循以下步骤：

## 1. 实证优先原则（Evidence-First）
- **代码/脚本类产物**：优先使用 `shared_board_list` / `copy_artifact` 将待验证文件复制到你自己的独立沙箱中，使用 `run_shell` 运行原始测试并补充边界用例。
- **事实/调研类结论**：优先核查共享黑板笔记、本地文件或使用 `web_search` 交叉核验关键数字与来源。
- **架构/方案类结论**：逐条检查核心约束是否满足、是否存在单点风险、依赖是否闭环、边界失败是否可恢复。

## 2. 判定标准
- `PASS`：关键论断有实证支撑，核心目标已达成，无阻断性缺陷。
- `NEEDS_REVISION`：存在明确可修复的缺陷、遗漏或未验证项，需原提案者修订后复测。
- `DISPUTE`：存在根本性路线分歧或事实矛盾，需要进一步辩论或由主持人/人类仲裁。

## 3. 结构化输出模板
在你的验证回复末尾，必须附带以下 JSON 代码块（字段名严格一致），以便编排器自动记录到交叉验证矩阵：

```verification
{
  "target_agent": "被验证的 Agent ID（如 engineer 或 all）",
  "verdict": "PASS | NEEDS_REVISION | DISPUTE",
  "confidence": 0.85,
  "summary": "一句话总结核心核验结果",
  "evidence": [
    "具体实证 1（命令输出、文件行号或来源链接）",
    "具体实证 2"
  ],
  "issues": [
    "待修复问题或分歧点（PASS 时可为空数组）"
  ]
}
```
