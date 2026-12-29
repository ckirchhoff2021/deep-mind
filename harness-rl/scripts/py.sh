#!/usr/bin/env bash
set -euo pipefail

# Low-concurrency, macOS-friendly runner reusing research-cli/.venv
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_PY="/Users/chenxiang/Downloads/Git/research-cli/.venv/bin/python"

if [[ ! -x "$VENV_PY" ]]; then
  echo "[error] Python environment not found at $VENV_PY" >&2
  exit 1
fi

export PYTHONPATH="$ROOT_DIR/src${PYTHONPATH:+:$PYTHONPATH}"
export OMP_NUM_THREADS="${OMP_NUM_THREADS:-2}"
export OPENBLAS_NUM_THREADS="${OPENBLAS_NUM_THREADS:-2}"
export VECLIB_MAXIMUM_THREADS="${VECLIB_MAXIMUM_THREADS:-2}"
export TOKENIZERS_PARALLELISM="false"
export KMP_DUPLICATE_LIB_OK="TRUE"

exec nice -n 10 "$VENV_PY" "$@"
