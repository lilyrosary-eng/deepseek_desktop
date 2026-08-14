# DeepSeek 桌面版 —— Windows 打包脚本
# 用法：在仓库根目录执行  pwsh scripts/build-windows.ps1
# 产物：target/release/bundle/nsis/*.exe

$ErrorActionPreference = "Stop"

$ROOT = Resolve-Path "$PSScriptRoot/.."
Write-Host "==> 仓库根目录: $ROOT"

# 1. 启用 Corepack 以锁定 pnpm 版本（package.json 中 packageManager: pnpm@9.12.0）
Write-Host "==> 启用 Corepack"
corepack enable

# 2. 构建内置 Harness（仅首次或 harness 变更后必需）
Write-Host "==> 构建 Harness"
Push-Location "$ROOT/harness"
try {
    pnpm install
    pnpm run build
}
finally {
    Pop-Location
}

# 3. 安装桌面壳依赖
Write-Host "==> 安装桌面壳依赖"
Push-Location "$ROOT"
try {
    pnpm install
}
finally {
    Pop-Location
}

# 4. 打包 Windows 安装包（nsis）
Write-Host "==> 打包 Windows (nsis)"
pnpm tauri build --bundles nsis

Write-Host "==> 完成。产物位于 target/release/bundle/nsis/"
