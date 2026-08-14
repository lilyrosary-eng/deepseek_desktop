# DeepSeek 桌面版 —— 统一打包入口（Windows 上运行）
# 用法：
#   pwsh scripts/build.ps1 windows     # 直接在 Windows 上打 nsis 包
#   pwsh scripts/build.ps1 linux       # 通过 WSL2 调用 scripts/build-linux.sh
#   pwsh scripts/build.ps1 macos       # 通过 WSL2 调用 scripts/build-macos.sh
#   pwsh scripts/build.ps1             # 不带参数默认打 windows
#
# 说明：
#   - windows 目标在本机 PowerShell 直接执行 build-windows.ps1。
#   - linux / macos 目标需要本机已安装并初始化 WSL2（wsl --install），
#     且 WSL 发行版内已配置好对应平台的构建依赖与 pnpm/node。
#     WSL 内打 macOS 包理论可行（交叉工具链复杂），通常仍建议在真实 Mac 上跑。

param(
    [Parameter(Position = 0)]
    [ValidateSet("windows", "linux", "macos")]
    [string]$Target = "windows"
)

$ErrorActionPreference = "Stop"
$ROOT = Resolve-Path "$PSScriptRoot/.."
$SCRIPTS = Resolve-Path "$PSScriptRoot"

switch ($Target) {
    "windows" {
        Write-Host "==> [windows] 本机 PowerShell 打包"
        & "$SCRIPTS/build-windows.ps1"
    }
    "linux" {
        Write-Host "==> [linux] 通过 WSL2 调用 build-linux.sh"
        wsl -- bash -c "cd '$ROOT' && bash scripts/build-linux.sh"
    }
    "macos" {
        Write-Host "==> [macos] 通过 WSL2 调用 build-macos.sh"
        Write-Host "    注意：WSL 内打 macOS 包需要 macOS 交叉工具链，通常建议在真实 Mac 上运行 scripts/build-macos.sh"
        wsl -- bash -c "cd '$ROOT' && bash scripts/build-macos.sh"
    }
}
