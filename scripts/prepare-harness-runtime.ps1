# Prepares a self-contained Harness runtime under src-tauri/resources/harness.
#
# This runtime is used when packaging the desktop app with `pnpm tauri build`.
# It installs the published @deepseek-ai/dsh CLI (and its production dependency
# closure) into the Tauri resource directory, which the Rust shell then locates
# via resource_dir/harness.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File .\scripts\prepare-harness-runtime.ps1
#
# The generated directory is git-ignored; run this before `tauri build` on a
# fresh checkout.
param(
    [string]$DshVersion = "0.1.0-rc.6"
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$Dest = Join-Path $RepoRoot 'src-tauri\resources\harness'

Write-Host "==> Preparing Harness runtime at $Dest"
if (Test-Path $Dest) {
    Remove-Item -Recurse -Force $Dest
}
New-Item -ItemType Directory -Force -Path $Dest | Out-Null

Write-Host "==> Installing @deepseek-ai/dsh@$DshVersion (production deps only)"
npm install --prefix $Dest "@deepseek-ai/dsh@$DshVersion" --omit=dev --no-audit --no-fund
if ($LASTEXITCODE -ne 0) {
    throw "npm install failed"
}

Write-Host "==> Approving required install scripts (node-pty, koffi, etc.)"
npm --prefix $Dest approve-scripts --all
if ($LASTEXITCODE -ne 0) {
    throw "npm approve-scripts failed"
}

Write-Host "==> Rebuilding native dependencies"
npm --prefix $Dest rebuild
if ($LASTEXITCODE -ne 0) {
    throw "npm rebuild failed"
}

$Bin = Join-Path $Dest 'node_modules\@deepseek-ai\dsh\lib\bin.js'
if (-not (Test-Path $Bin)) {
    throw "runtime install did not produce $Bin"
}

Write-Host "==> Done. Runtime size:"
$SizeMB = [math]::Round(((Get-ChildItem $Dest -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "    $SizeMB MB"
Write-Host "Next: pnpm tauri build"
