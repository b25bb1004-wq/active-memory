#!/usr/bin/env bash
# Builds the Windows installer: release amem-mcp as a Tauri sidecar, then the NSIS bundle.
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS=4
triple=$(rustc --print host-tuple)
cargo build --release -p amem-mcp
mkdir -p app/src-tauri/binaries
cp target/release/amem-mcp.exe "app/src-tauri/binaries/amem-mcp-$triple.exe"
(cd app && npm run tauri build)
ls -la target/release/bundle/nsis/
