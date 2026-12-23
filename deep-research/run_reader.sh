#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHON_BIN="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python"
HOST="${READER_HOST:-127.0.0.1}"
PORT="${READER_PORT:-8787}"

if [[ ! -x "$PYTHON_BIN" ]]; then
  echo "未找到 research-cli Python 环境: $PYTHON_BIN" >&2
  exit 1
fi

cd "$SCRIPT_DIR"
echo "启动 Deep Research AI 阅读器: http://${HOST}:${PORT}"
exec "$PYTHON_BIN" -m uvicorn reader.app:app --host "$HOST" --port "$PORT" --reload
