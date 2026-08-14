# DeepSeek desktop - Windows packaging script
# Usage: in repo root run  powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1
# Output: target/release/bundle/nsis/*.exe

$ErrorActionPreference = "Stop"

# Log: redirect to scripts/logs/Windows/, timestamped, also shown on console
$LOG_DIR = Join-Path $PSScriptRoot "logs/Windows"
if (-not (Test-Path $LOG_DIR)) { New-Item -ItemType Directory -Path $LOG_DIR -Force | Out-Null }
$LOG_FILE = Join-Path $LOG_DIR ("build-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
Start-Transcript -Path $LOG_FILE -Append | Out-Null

$ROOT = Resolve-Path "$PSScriptRoot/.."
Write-Host "==> Repo root: $ROOT"
Write-Host "==> Log file: $LOG_FILE"

# 1. Ensure pnpm is available (package.json pins pnpm@9.12.0 via corepack)
Write-Host "==> Ensuring pnpm is available"
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
    Write-Host "    pnpm not found; trying corepack, then npm global install"
    if (Get-Command corepack -ErrorAction SilentlyContinue) {
        corepack enable
        corepack prepare pnpm@9.12.0 --activate
    } elseif (Get-Command npm -ErrorAction SilentlyContinue) {
        npm i -g pnpm@9.12.0
    } else {
        Write-Host "    ERROR: neither pnpm, corepack nor npm found. Install Node.js + pnpm first." -ForegroundColor Red
        Stop-Transcript | Out-Null
        exit 1
    }
}

# 2. Build the bundled Harness (only needed first time or after harness changes)
Write-Host "==> Building Harness"
Push-Location "$ROOT/harness"
try {
    pnpm install
    if ($LASTEXITCODE -ne 0) { throw "pnpm install (harness) failed" }
    pnpm run build
    if ($LASTEXITCODE -ne 0) { throw "pnpm run build (harness) failed" }
}
finally {
    Pop-Location
}

# 3. Install desktop shell dependencies
Write-Host "==> Installing desktop shell dependencies"
Push-Location "$ROOT"
try {
    pnpm install
    if ($LASTEXITCODE -ne 0) { throw "pnpm install (desktop shell) failed" }
}
finally {
    Pop-Location
}

# 4. Build Windows installer (nsis)
Write-Host "==> Building Windows (nsis)"
pnpm tauri build --bundles nsis
if ($LASTEXITCODE -ne 0) { throw "pnpm tauri build (nsis) failed" }

Write-Host "==> Done. Bundles are in target/release/bundle/nsis/"
Stop-Transcript | Out-Null
