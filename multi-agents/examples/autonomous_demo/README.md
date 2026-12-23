# `mas` 自治长任务 CLI 使用示例

本目录提供了一套完整的「外接知识库 + 自定义角色组装 + 自治里程碑持续执行」示例。

## 1. 先安装全局 `mas` 命令（可选）

```bash
bash scripts/install_cli.sh
# 若未加入 PATH，可直接使用仓库内 ./run.sh 代替 mas
```

## 2. 查看统一能力清单（技能 + 工具 + 外接知识库）

系统自动将全部可用技能、内置/外部工具与外接知识库（含 `/Users/chenxiang/Downloads/Git/deep-research`）维护在单一文件 [configs/capabilities_catalog.yaml](../../configs/capabilities_catalog.yaml)：

```bash
mas catalog
mas kb                          # 查看已接入知识库与文档数
mas kb --search "AgentFramework" # 直接检索 deep-research 知识库
```

## 3. 无人值守持续执行示例（带自定义角色 + hybrid 双运行时）

```bash
mas auto \
  --goal-file examples/autonomous_demo/goal.md \
  --roles-file examples/autonomous_demo/roles.yaml \
  --runtime hybrid \
  --output-dir ./outputs/demo_scheduler \
  --max-cycles 20
```

- 执行过程中随时可按 `Ctrl+C` 优雅保存断点，然后通过 `mas resume <session_id>` 从未完成的里程碑无损继续。
- 如需让 Agent 只读参考当前代码仓库上下文，可追加 `--workdir .`（加上 `--apply-verified` 可在验收通过后自动同步验证产物）。

## 4. 交互式长任务终端（边看边调）

```bash
mas repl --runtime hybrid --roles-file examples/autonomous_demo/roles.yaml
```

进入后可直接输入任务目标，或在任意时刻使用斜杠命令：
- `/kb 强化学习`：查本地知识库
- `/catalog`：查看统一能力清单
- `/plan` / `/roles`：查看里程碑与动态生成的角色
- `/add-role 增加一位并发竞态审查专家`：动态设计并追加新角色
- `/save-role <agent_id>`：把动态生成的好用角色永久保存到常驻角色库
- `/steer 请额外补充对超时取消的边界测试`：人工干预并继续推进
