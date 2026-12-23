#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${1:-${HOME}/.local/bin}"
TARGET_BIN="${TARGET_DIR}/mas"

mkdir -p "${TARGET_DIR}"

cat > "${TARGET_BIN}" <<EOF
#!/usr/bin/env bash
exec "${PROJECT_ROOT}/run.sh" "\$@"
EOF

chmod +x "${TARGET_BIN}" "${PROJECT_ROOT}/run.sh"

echo "Installed global CLI wrapper: ${TARGET_BIN}"
if [[ ":${PATH}:" != *":${TARGET_DIR}:"* ]]; then
  echo "Note: add '${TARGET_DIR}' to your PATH (e.g. export PATH=\"${TARGET_DIR}:\$PATH\" in ~/.zshrc)"
fi
