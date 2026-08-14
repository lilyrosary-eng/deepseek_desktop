# DeepSeek desktop - Linux packaging (triggered from Windows)
# Usage: in repo root run  powershell -ExecutionPolicy Bypass -File scripts/build-linux.ps1
# Behavior:
#   - If WSL2 is available, automatically enters WSL and calls scripts/build-linux.sh
#     to build deb / rpm / appimage inside the Linux subsystem.
#   - If WSL is not available, prints instructions to run build-linux.sh on a Linux machine.
# Output: target/release/bundle/{deb,rpm,appimage}/...

$ErrorActionPreference = "Stop"
$ROOT = Resolve-Path "$PSScriptRoot/.."
$SCRIPTS = Resolve-Path "$PSScriptRoot"

# Log: redirect to scripts/logs/Linux/, timestamped, also shown on console
$LOG_DIR = Join-Path $SCRIPTS "logs/Linux"
if (-not (Test-Path $LOG_DIR)) { New-Item -ItemType Directory -Path $LOG_DIR -Force | Out-Null }
$LOG_FILE = Join-Path $LOG_DIR ("build-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
Start-Transcript -Path $LOG_FILE -Append | Out-Null
Write-Host "==> Log file: $LOG_FILE"

# Check whether WSL is available
$wslOk = $false
try {
    $null = wsl --status 2>$null
    $wslOk = $?
} catch {
    $wslOk = $false
}

if ($wslOk) {
    # Convert the Windows path to a WSL-recognizable POSIX path (e.g. /mnt/c/Users/...)
    $WSL_ROOT = (wsl wslpath -u "$ROOT" 2>$null).Trim()
    Write-Host "==> WSL detected, entering WSL to call build-linux.sh"
    wsl -- bash -c "cd '$WSL_ROOT' && bash scripts/build-linux.sh"
    Write-Host "==> Done. Bundles are in WSL at $WSL_ROOT/target/release/bundle/{deb,rpm,appimage}/"
} else {
    Write-Host "==> WSL not detected; cannot build Linux bundles directly on Windows." -ForegroundColor Yellow
    Write-Host "   Run the following on a Linux machine (or a WSL with Linux env):" -ForegroundColor Yellow
    Write-Host "     cd <repo root>" -ForegroundColor Cyan
    Write-Host "     bash scripts/build-linux.sh" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "   Linux system dependencies (Ubuntu/Debian example) needed first:" -ForegroundColor Yellow
    Write-Host "     sudo apt update" -ForegroundColor Cyan
    Write-Host "     sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev \" -ForegroundColor Cyan
    Write-Host "         libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev \" -ForegroundColor Cyan
    Write-Host "         libjavascriptcoregtk-4.1-dev" -ForegroundColor Cyan
    Stop-Transcript | Out-Null
    exit 1
}
Stop-Transcript | Out-Null
