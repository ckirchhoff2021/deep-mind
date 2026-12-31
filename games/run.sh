#!/usr/bin/env bash
# 3D & WebGL Games 统一启动脚本
# 复用 /Users/chenxiang/Downloads/Git/research-cli/.venv 运行环境
# 用法：
#   bash run.sh            # 默认端口 8920
#   bash run.sh 8930       # 指定端口
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

PORT="${1:-8920}"
PYTHON_BIN="${PYTHON_BIN:-/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python}"

if [[ ! -x "$PYTHON_BIN" ]]; then
  echo "❌ 未找到复用的 Python 环境: $PYTHON_BIN" >&2
  echo "   可通过环境变量 PYTHON_BIN=/path/to/python 指定。" >&2
  exit 1
fi

echo "🚀 Three.js / WebGL Games Hub → http://127.0.0.1:${PORT}"
echo "   ├─ 🍃 云野纪 · WINDVALE (开放世界冒险):    http://127.0.0.1:${PORT}/apps/windvale/"
echo "   ├─ 🐵 云海斗战：齐天纪 V3.0:             http://127.0.0.1:${PORT}/apps/wukong/"
echo "   ├─ ⚔️ 凌霄战境：天穹觉醒 V2:             http://127.0.0.1:${PORT}/apps/aetherpeak/"
echo "   ├─ 🏰 AETHER BASTION 3D (深度策略塔防):  http://127.0.0.1:${PORT}/apps/bastion/"
echo "   ├─ 🌌 Cosmos Lab (7 大宇宙奇观):         http://127.0.0.1:${PORT}/apps/cosmos/"
echo "   ├─ 🛸 HYPERDRIFT 3D (星轨突袭 3D 游戏):  http://127.0.0.1:${PORT}/apps/hyperdrift/"
echo "   └─ 🕹️ CYBER PINBALL 3D (赛博 3D 弹球机): http://127.0.0.1:${PORT}/apps/pinball/"
exec "$PYTHON_BIN" -m uvicorn server:app --host 127.0.0.1 --port "${PORT}"
