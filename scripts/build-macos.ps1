# DeepSeek 桌面版 —— macOS 打包（在 Windows 上触发）
# 用法：在仓库根目录执行  pwsh scripts/build-macos.ps1
# 说明：
#   macOS 的 .app / .dmg 必须在 macOS 系统上构建（需要 Xcode 命令行工具与
#   macOS 签名/公证环境），Windows 与 WSL 均无法直接产出可用的 macOS 原生包。
#   本脚本仅做检查并给出在 Mac 上执行的命令，不会尝试在 Windows 上交叉编译。
#
# 在 Mac 上的前置要求：
#   - 安装 Xcode 命令行工具：xcode-select --install
#   - macOS 10.15 及以上
#   - 未配置苹果开发者账号时，tauri.conf.json 中 signingIdentity 已设为 "-"
#     可做临时自签名，本地能正常打开；分发给他人建议走正式签名 + 公证。

$ErrorActionPreference = "Stop"

Write-Host "==> macOS 包无法在 Windows 上构建，请在 Mac 机器上执行以下命令：" -ForegroundColor Yellow
Write-Host ""
Write-Host "   cd <仓库根目录>" -ForegroundColor Cyan
Write-Host "   bash scripts/build-macos.sh" -ForegroundColor Cyan
Write-Host ""
Write-Host "   如需通用二进制（Apple Silicon + Intel）：" -ForegroundColor Yellow
Write-Host "   pnpm tauri build --target universal-apple-darwin --bundles app,dmg" -ForegroundColor Cyan
Write-Host ""
Write-Host "   Mac 前置：xcode-select --install （并确认 macOS >= 10.15）" -ForegroundColor Yellow
exit 0
