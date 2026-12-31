#!/usr/bin/env bash
# macOS M1 (Apple Silicon) local launch script for TSL6 WebBLE v2.10
# Serves public/ on http://127.0.0.1:8080 without external network access.

set -euo pipefail

# Ensure Apple Silicon Homebrew node path is available on macOS M1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-8080}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (v18+) is required. On macOS M1 install via: brew install node" >&2
  exit 1
fi

echo "Starting TSL6 WebBLE v2.10 localhost server on http://127.0.0.1:${PORT} ..."
PORT="${PORT}" exec node "${SCRIPT_DIR}/dev-server.mjs"
