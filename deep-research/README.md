# Deep Research 深度技术调研报告归档

本仓库是一个**深度技术调研（Deep Research）报告归档项目**，使用纯静态单文件 HTML 存放高质量的中文技术调研报告，无构建工具、包管理器或后端服务。

## 仓库结构

- `docs/`：全部调研报告存放目录，每份报告为一个独立的 `.html` 文件（UTF-8 编码，约 500–3,000 行）。
- `reader/`：本地 AI 阅读器源码（FastAPI 后端 + 原生三栏前端 + 同源 `iframe` 划词高亮桥接脚本），复用 `research-cli/.venv` 与 `.env`。
- `run_reader.sh`：一键启动本地 AI 阅读器的脚本（默认 `http://127.0.0.1:8787`）。
- `reader_data/`：阅读器自动创建的本地 SQLite 数据目录（已写入 `.gitignore`），保存摘要缓存、问答历史、划词标记与笔记。
- `AGENTS.md`：Agent 协作与环境复用配置（直接复用兄弟仓库 `/Users/chenxiang/Downloads/Git/research-cli` 的 Python 环境、`.env` 与核心 Skills）。
- 根目录目前仅包含上述文档与 Git 元数据（注意：历史提交中已追踪 `.DS_Store`，提交时不要主动修改或新增此类系统文件）。

### 现有报告清单

| 文件 | 主题 | 特点 |
| --- | --- | --- |
| `docs/AgentFramework.html` | Agent 系统架构演进与主流 Harness Agent（2026 年 12 月） | 单文件离线，含亮/暗色切换按钮、68 个外部参考文献链接、SVG 图表、目录、打印样式 |
| `docs/FastInference.html` | 大模型推理加速技术方案全景调研 | 单文件离线，含暗色模式、SVG 图表 |
| `docs/JEPA.html` | JEPA 深度技术调研（截至 2026 年末） | 单文件离线，含暗色模式、SVG 图表、公式排版 |
| `docs/Quantize.html` | 大语言模型量化技术方案全景深度调研 | 单文件离线，含暗色模式 |
| `docs/RSI.html` | RSI 深度技术调研（递归自我改进、量化金融 RSI 等） | 单文件离线，含暗色模式、SVG 图表、参考文献 |
| `docs/harness-rl.html` | Harness-RL 技术全景深度调研（扩展版） | **唯一依赖外部 CDN**（Google Fonts、KaTeX）的文件 |
| `docs/Harness-RL技术方向调研.html` | Harness-RL 技术全景深度调研（精简版，与上者标题相同） | 纯静态无 JS/暗色模式；改动前请先确认目标文件 |
| `docs/PostTraining.html` | 大模型后训练技术深度调研报告（2025—2026） | 纯静态无 JS/暗色模式 |
| `docs/大模型蒸馏.html` | 大模型蒸馏技术全景深度调研 | 单文件离线，含暗色模式、SVG 图表 |
| `docs/强化学习.html` | 大模型强化学习算法全景调研 | 单文件离线，含暗色模式、SVG 图表 |
| `docs/预训练.html` | 大模型预训练与继续预训练技术深度调研 | 单文件离线，无 JS |
| `docs/36岁.html` | 个人职业/人生架构调研（非模型算法主题） | 单文件离线，含暗色模式、SVG 图表 |

## 新增与编辑报告规范

1. **存放位置与命名**
   - 所有调研报告统一放在 `docs/` 目录下。
   - 文件名简洁明确，沿用现有风格（如 `TopicName.html` 或 `中文主题.html`）。
   - 避免为完全相同的主题重复新建文件；如需保留历史版本或合并 `Harness-RL` 系列重复文档，先与用户确认。

2. **语言与内容质量**
   - 文档声明 `<html lang="zh-CN">`，正文使用简体中文；专有名词、模型名、论文标题、代码/API 标识符保留英文。
   - 调研报告应在 `<title>` 或导语中标注**信息截止时间**（如 `截至 2026 年末` 或 `2026 年 12 月`）。
   - **严谨引用**：优先链接一手来源（arXiv 论文、官方文档、官方博客、GitHub 仓库）；明确区分已验证数据与估算/推断；严禁编造论文、数据、基准分数或 URL。
   - 对于时效性强的技术结论，新增或更新时应核实来源是否仍然准确。

3. **单文件自包含原则**
   - 默认所有报告必须**离线可用**：CSS（`<style>`）、交互逻辑（`<script>`）与图表（内联 `<svg>`）全部内联到单个 HTML 中。
   - **不要新增外部 CDN 依赖**（如 Google Fonts、jsDelivr、unpkg、cdnjs 等），除非用户明确要求。参考 `docs/AgentFramework.html` 或 `docs/JEPA.html` 的系统字体栈与离线设计。
   - 外链 `<a href="https://...">` 仅用于正文引用和参考文献。

4. **视觉与交互基线**
   - 使用 CSS 自定义属性（`:root`）管理主题色、背景、边框与文字颜色。
   - 支持浅色/深色模式（`@media (prefers-color-scheme: dark)`，建议同时支持 `data-theme` 手动切换）。
   - 提供清晰的层级目录（TOC / 侧边栏）与锚点跳转。
   - 包含 `@media print` 样式，保证导出 PDF / 打印可读。
   - 保持移动端与桌面端自适应排版及足够的文字对比度。

## AI 阅读器使用方式

```bash
chmod +x run_reader.sh   # 首次运行可执行
./run_reader.sh
```

打开浏览器访问 `http://127.0.0.1:8787`（可通过 `READER_PORT=9000 ./run_reader.sh` 自定义端口）。支持：

- **原文完整渲染**：同源 `iframe` 加载 `docs/*.html`，保留每份报告自带样式、SVG 图表与交互，不修改原文件。
- **AI 摘要与流式问答**：默认复用 `research-cli/.env` 中的 `BRAIN_*` 模型，顶栏可切换 `LITE_*` / `SMALL_*`。
- **划词 4 色标记与批注**：在正文中选中文字弹出菜单，支持黄/绿/蓝/粉高亮、添加批注、问 AI，刷新后自动恢复位置并支持点击定位闪烁。
- **笔记沉淀与导出**：支持 AI 一键整合摘要/标记/问答生成结构化笔记、Markdown 编辑与预览（`Cmd/Ctrl + S` 保存）、跨文档「全部笔记」检索，以及导出单篇 Markdown。

## 维护与提交注意事项

- 每份报告体积较大（30KB–185KB，500–3,000 行），编辑时建议做精准、局部的修改，避免无意义的大面积重排或重写样式。
- 未经确认，避免删除/合并现有报告、新增 `index.html` 导航页或引入构建框架（如 Vite、Astro、MkDocs）。
- 不要提交 `.DS_Store` 等无关文件，提交前用 `git status` 和 `git diff` 核对改动范围。

## 验证清单

本仓库没有自动化测试或构建命令。修改或新增 HTML 后，至少完成以下检查：

1. **编码与结构检查**：确认为 UTF-8、包含完整的 `<!DOCTYPE html>`、`<meta charset="UTF-8">`、`<title>`，无未闭合标签或破坏性的编辑残留。
2. **链接与依赖检查**：核对新增的内部 `#anchor` 均有对应 `id`；确认未误引入外部 CDN 脚本/样式/字体。
3. **脚本与渲染检查**：如修改了内联 `<script>`，确保无语法错误；条件允许时在浏览器中分别预览浅色模式、深色模式及目录跳转/交互组件。
4. **Git 检查**：运行 `git status` 与 `git diff --stat`，确认仅修改了目标文件且未混入 `.DS_Store` 或临时文件。

可用以下只读命令快速巡检 `docs/` 报告元数据：

```bash
python3 -c '
import glob, re, os
for p in sorted(glob.glob("docs/*.html")):
    t = open(p, encoding="utf-8", errors="replace").read()
    m = re.search(r"<title>(.*?)</title>", t, re.S)
    title = re.sub(r"\s+", " ", m.group(1).strip()) if m else "N/A"
    cdns = re.findall(r"(?:src|href)=[\x27\"](https?://(?:cdn\.|fonts\.|unpkg\.|cdnjs\.)[^\x27\"]+)", t)
    print(f"{os.path.basename(p)} | {len(t.encode())//1024}KB | cdns={len(set(cdns))} | {title}")
'
```
