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
# runtime. Each entry maps its workspace path to the published package name.
$OverlayPackages = @(
    @{ Path = 'packages\client\ui-model-selection'; Package = '@deepseek-ai\dsh-client-ui-model-selection' },
    @{ Path = 'packages\sandbox\sandbox'; Package = '@deepseek-ai\dsh-sandbox' },
    @{ Path = 'packages\shell\tool-bash'; Package = '@deepseek-ai\dsh-tool-bash' },
    @{ Path = 'packages\shell\tool-pwsh'; Package = '@deepseek-ai\dsh-tool-pwsh' },
    @{ Path = 'packages\fs\tool-fs'; Package = '@deepseek-ai\dsh-tool-fs' }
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

foreach ($overlay in $OverlayPackages) {
    $srcPkg = Join-Path (Join-Path $RepoRoot 'harness') $overlay.Path
    $destPkg = Join-Path (Join-Path $Dest 'node_modules') $overlay.Package
    if (-not (Test-Path (Join-Path $srcPkg 'lib'))) {
        Write-Host "==> WARNING: local package $($overlay.Path) has no lib output; skipping overlay"
        continue
    }
    if (-not (Test-Path $destPkg)) {
        Write-Host "==> WARNING: published runtime has no $($overlay.Package); skipping overlay"
        continue
    }
    Write-Host "==> Overlaying local $($overlay.Package) lib into runtime"
    robocopy (Join-Path $srcPkg 'lib') $destPkg /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -gt 7) {
        throw "robocopy failed for $($overlay.Package) with exit code $LASTEXITCODE"
    }
}

$Bin = Join-Path $Dest 'node_modules\@deepseek-ai\dsh\lib\bin.js'
if (-not (Test-Path $Bin)) {
    throw "runtime install did not produce $Bin"
}

# Write a small runtime manifest used by the About page and future safe upgrades.
$Manifest = [ordered]@{
    schemaVersion = 1
    desktopVersion = (Get-Content -Raw (Join-Path $RepoRoot 'package.json') | ConvertFrom-Json).version
    dshVersion = $DshVersion
    buildId = (Get-Date -Format 'yyyyMMdd-HHmmss')
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    runtimeSource = 'mixed'
    packages = @(
        foreach ($overlay in $OverlayPackages) {
            [ordered]@{
                name = $overlay.Package
                source = 'local-overlay'
                version = $DshVersion
            }
        }
    )
}
$ManifestPath = Join-Path $Dest '.dsh-runtime-manifest.json'
$Manifest | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $ManifestPath
Write-Host "==> Wrote runtime manifest: $ManifestPath"

Write-Host "==> Done. Runtime size:"
$SizeMB = [math]::Round(((Get-ChildItem $Dest -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
Write-Host "    $SizeMB MB"
Write-Host "Next: pnpm tauri build"
