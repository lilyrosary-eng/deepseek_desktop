#!/usr/bin/env bash
# DeepSeek 桌面版 —— macOS 打包脚本
# 用法：在仓库根目录执行  bash scripts/build-macos.sh
# 产物：target/release/bundle/macos/*.app、dmg/*.dmg
#
# 前置要求：
#   - 安装 Xcode 命令行工具：xcode-select --install
#   - 需 macOS 10.15 及以上
#   - 未配置苹果开发者账号时，tauri.conf.json 中 signingIdentity 已设为 "-"
#     可做临时自签名，本地能正常打开；分发给他人建议走正式签名 + 公证。
#   - 架构：Apple Silicon 本机出 arm64，Intel 本机出 x64；
#     通用二进制用：pnpm tauri build --target universal-apple-darwin --bundles app,dmg

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# 日志：重定向到 scripts/logs/Mac/，按时间戳命名，同时输出到控制台
LOG_DIR="$ROOT/scripts/logs/Mac"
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

# 4. 打包 macOS 包（app / dmg）
echo "==> 打包 macOS (app dmg)"
pnpm tauri build --bundles app,dmg

echo "==> 完成。产物位于 target/release/bundle/{macos,dmg}/"
