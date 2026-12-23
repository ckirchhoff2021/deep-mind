#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RESEARCH_CLI_ROOT="${RESEARCH_CLI_ROOT:-/Users/chenxiang/Downloads/Git/research-cli}"

if [[ -x "${PROJECT_ROOT}/.venv/bin/python" ]]; then
  PYTHON_BIN="${PROJECT_ROOT}/.venv/bin/python"
elif [[ -x "${RESEARCH_CLI_ROOT}/.venv/bin/python" ]]; then
  PYTHON_BIN="${RESEARCH_CLI_ROOT}/.venv/bin/python"
else
  PYTHON_BIN="$(command -v python3)"
fi

export PYTHONPATH="${PROJECT_ROOT}/src:${PYTHONPATH:-}"
export RESEARCH_CLI_ROOT

if [[ $# -eq 0 ]]; then
  exec "${PYTHON_BIN}" -m multi_agents.cli serve --host 127.0.0.1 --port 8765
else
  exec "${PYTHON_BIN}" -m multi_agents.cli "$@"
fi
