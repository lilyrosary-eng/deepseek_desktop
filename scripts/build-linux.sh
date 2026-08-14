#!/usr/bin/env bash
# DeepSeek 桌面版 —— Linux 打包脚本
# 用法：在仓库根目录执行  bash scripts/build-linux.sh
# 产物：target/release/bundle/deb/*.deb、rpm/*.rpm、appimage/*.AppImage
#
# 系统依赖（Ubuntu/Debian 示例，需提前安装）：
#   sudo apt update
#   sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev \
#       libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev \
#       libjavascriptcoregtk-4.1-dev

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# 日志：重定向到 scripts/logs/Linux/，按时间戳命名，同时输出到控制台
LOG_DIR="$ROOT/scripts/logs/Linux"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/build-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG_FILE") 2>&1
echo "==> 日志文件: $LOG_FILE"

echo "==> 仓库根目录: $ROOT"

# 1. 启用 Corepack 以锁定 pnpm 版本（package.json 中 packageManager: pnpm@9.12.0）
echo "==> 启用 Corepack"
corepack enable || true

# 2. 构建内置 Harness（仅首次或 harness 变更后必需）
echo "==> 构建 Harness"
pushd "$ROOT/harness" >/dev/null
pnpm install
pnpm run build
popd >/dev/null

# 3. 安装桌面壳依赖
echo "==> 安装桌面壳依赖"
pushd "$ROOT" >/dev/null
pnpm install
popd >/dev/null

# 4. 打包 Linux 包（deb / rpm / appimage）
echo "==> 打包 Linux (deb rpm appimage)"
pnpm tauri build --bundles deb,rpm,appimage

echo "==> 完成。产物位于 target/release/bundle/{deb,rpm,appimage}/"
