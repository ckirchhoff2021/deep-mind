# 复杂任务示例：基于本地 Deep Research 知识库设计并验证 Agent 执行调度器

请团队协作完成以下端到端任务，并全部通过独立实证验收：

1. **知识库调研与方案设计**：
   - 检索本地 `deep_research` 知识库（重点参考 `docs/AgentFramework.html` 与 `docs/FastInference.html`），提炼 3 条适用于多 Agent 工具调度与推理加速的核心工程原则，并标注引用文档路径。
   - 基于这些原则，设计一个轻量级 Python 异步任务调度器（支持并发限流、超时重试、幂等去重与执行指标统计），把架构文档发布到共享黑板 `scheduler_design.md`。
2. **原型实现与自测**：
   - 在独立沙箱中实现可运行的 `async_scheduler.py` 及对应测试脚本 `test_async_scheduler.py`（覆盖正常并发、失败重试、幂等去重、超时处理 4 个场景），运行通过后发布到共享产物区。
3. **独立复现验收**：
   - 验收官将 `async_scheduler.py` 与 `test_async_scheduler.py` 复制到自己的独立沙箱重跑验证，并核对设计文档与知识库出处一致性，全部达标后输出 `PASS` 并汇总最终交付报告。
