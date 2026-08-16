# Prepares a self-contained Harness runtime under src-tauri/resources/harness.
#
# This runtime is used when packaging the desktop app with `pnpm tauri build`.
# It deploys the LOCAL @deepseek-ai/dsh CLI (and its production dependency
# closure) from the harness workspace into the Tauri resource directory, so
# local client UI changes are included in the packaged app. The Rust shell then
# locates the runtime via resource_dir/harness.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File .\scripts\prepare-harness-runtime.ps1
#
# The generated directory is git-ignored; run this before `tauri build` on a
# fresh checkout.
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$HarnessRoot = Join-Path $RepoRoot 'harness'
$Dest = Join-Path $RepoRoot 'src-tauri\resources\harness'

Write-Host "==> Preparing local Harness runtime at $Dest"
if (Test-Path $Dest) {
    Remove-Item -Recurse -Force $Dest
}
New-Item -ItemType Directory -Force -Path $Dest | Out-Null

Write-Host "==> Deploying local @deepseek-ai/dsh (production deps only)"
Push-Location $HarnessRoot
try {
    pnpm --filter @deepseek-ai/dsh deploy --prod --legacy $Dest
    if ($LASTEXITCODE -ne 0) {
        throw "pnpm deploy failed"
    }
}
finally {
    Pop-Location
}

$Bin = Join-Path $Dest 'lib\bin.js'
if (-not (Test-Path $Bin)) {
    $Bin = Join-Path $Dest 'node_modules\@deepseek-ai\dsh\lib\bin.js'
}
if (-not (Test-Path $Bin)) {
    throw "runtime deploy did not produce lib/bin.js or node_modules/@deepseek-ai/dsh/lib/bin.js"
}

Write-Host "==> Done. Runtime size:"
$SizeMB = [math]::Round(((Get-ChildItem $Dest -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "    $SizeMB MB"
Write-Host "Next: pnpm tauri build"
