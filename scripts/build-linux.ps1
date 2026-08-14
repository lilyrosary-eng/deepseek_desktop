# DeepSeek 桌面版 —— Linux 打包（在 Windows 上触发）
# 用法：在仓库根目录执行  pwsh scripts/build-linux.ps1
# 行为：
#   - 若本机已安装并可用 WSL2，则自动进入 WSL 调用 scripts/build-linux.sh，
#     在 Linux 子系统内完成 deb / rpm / appimage 打包。
#   - 若没有 WSL，则提示你需在 Linux 机器上执行对应的 build-linux.sh。
# 产物：target/release/bundle/{deb,rpm,appimage}/...

$ErrorActionPreference = "Stop"
$ROOT = Resolve-Path "$PSScriptRoot/.."
$SCRIPTS = Resolve-Path "$PSScriptRoot"

# 检查 WSL 是否可用
$wslOk = $false
try {
    $null = wsl --status 2>$null
    $wslOk = $?
} catch {
    $wslOk = $false
}

if ($wslOk) {
    Write-Host "==> 检测到 WSL，进入 WSL 调用 build-linux.sh"
    wsl -- bash -c "cd '$ROOT' && bash scripts/build-linux.sh"
    Write-Host "==> 完成。产物位于 WSL 内 $ROOT/target/release/bundle/{deb,rpm,appimage}/"
} else {
    Write-Host "==> 未检测到 WSL，无法在 Windows 上直接打出 Linux 包。" -ForegroundColor Yellow
    Write-Host "   请在 Linux 机器（或已配置 Linux 环境的 WSL）上执行：" -ForegroundColor Yellow
    Write-Host "     cd <仓库根目录>" -ForegroundColor Cyan
    Write-Host "     bash scripts/build-linux.sh" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "   Linux 系统依赖（Ubuntu/Debian 示例）需提前安装：" -ForegroundColor Yellow
    Write-Host "     sudo apt update" -ForegroundColor Cyan
    Write-Host "     sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev \" -ForegroundColor Cyan
    Write-Host "         libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev \" -ForegroundColor Cyan
    Write-Host "         libjavascriptcoregtk-4.1-dev" -ForegroundColor Cyan
    exit 1
}
