# Prepares a self-contained Harness runtime under src-tauri/resources/harness.
#
# This runtime is used when packaging the desktop app with `pnpm tauri build`.
# It installs the published @deepseek-ai/dsh CLI (and its production dependency
# closure) into the Tauri resource directory, then overlays locally changed
# client packages so local UI fixes are included in the packaged app. The Rust
# shell then locates the runtime via resource_dir/harness.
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

# Local workspace packages whose built output should override the published
# runtime. Add entries here whenever a local client/harness change must ship
# inside the packaged app.
$OverlayPackages = @(
    'ui-model-selection'
)

Write-Host "==> Preparing Harness runtime at $Dest"
if (Test-Path $Dest) {
    Remove-Item -Recurse -Force $Dest
}
New-Item -ItemType Directory -Force -Path $Dest | Out-Null

# Remove previously copied runtime from Tauri target dirs so stale layouts
# (e.g. a prior pnpm deploy with root lib/ and config/) never leak into a build.
foreach ($stale in @(
    (Join-Path $RepoRoot 'src-tauri\target\release\resources\harness'),
    (Join-Path $RepoRoot 'src-tauri\target\debug\resources\harness')
)) {
    if (Test-Path $stale) {
        Write-Host "==> Removing stale runtime copy: $stale"
        Remove-Item -Recurse -Force $stale
    }
}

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

foreach ($name in $OverlayPackages) {
    $srcPkg = Join-Path $RepoRoot "harness\packages\client\$name"
    $destPkg = Join-Path $Dest "node_modules\@deepseek-ai\dsh-client-$name"
    if (-not (Test-Path (Join-Path $srcPkg 'lib'))) {
        Write-Host "==> WARNING: local package $name has no lib output; skipping overlay"
        continue
    }
    if (-not (Test-Path $destPkg)) {
        Write-Host "==> WARNING: published runtime has no @deepseek-ai/dsh-client-$name; skipping overlay"
        continue
    }
    Write-Host "==> Overlaying local $name lib into runtime"
    Copy-Item -Path (Join-Path $srcPkg 'lib') -Destination $destPkg -Recurse -Force
}

$Bin = Join-Path $Dest 'node_modules\@deepseek-ai\dsh\lib\bin.js'
if (-not (Test-Path $Bin)) {
    throw "runtime install did not produce $Bin"
}

Write-Host "==> Done. Runtime size:"
$SizeMB = [math]::Round(((Get-ChildItem $Dest -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "    $SizeMB MB"
Write-Host "Next: pnpm tauri build"
