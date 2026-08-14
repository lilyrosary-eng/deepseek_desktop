# DeepSeek desktop - Linux packaging (triggered from Windows)
# Usage: in repo root run  powershell -ExecutionPolicy Bypass -File scripts/build-linux.ps1
#
# NOTE: Linux bundles (deb / rpm / appimage) must be built on a Linux system
# (or inside a WSL2 that has the Linux build deps installed). This script runs
# on Windows and only prints the commands to run on the Linux side, writing a
# log to scripts/logs/Linux/. It does NOT attempt to call WSL automatically,
# because that requires provisioning the Linux build dependencies first.
#
# To actually build on Linux:
#   - On a real Linux machine, or inside WSL2 after installing deps:
#       cd <repo root>
#       bash scripts/build-linux.sh
#   - Required system packages (Ubuntu/Debian example):
#       sudo apt update
#       sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev \
#           libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev \
#           libjavascriptcoregtk-4.1-dev
# Output: target/release/bundle/{deb,rpm,appimage}/...

$ErrorActionPreference = "Stop"

# Log: redirect to scripts/logs/Linux/, timestamped, also shown on console
$LOG_DIR = Join-Path $PSScriptRoot "logs/Linux"
if (-not (Test-Path $LOG_DIR)) { New-Item -ItemType Directory -Path $LOG_DIR -Force | Out-Null }
$LOG_FILE = Join-Path $LOG_DIR ("build-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
Start-Transcript -Path $LOG_FILE -Append | Out-Null
Write-Host "==> Log file: $LOG_FILE"

Write-Host "==> Linux bundles cannot be built directly on Windows." -ForegroundColor Yellow
Write-Host "   Run the following on a Linux machine (or inside WSL2 with Linux deps):" -ForegroundColor Yellow
Write-Host "     cd <repo root>" -ForegroundColor Cyan
Write-Host "     bash scripts/build-linux.sh" -ForegroundColor Cyan
Write-Host ""
Write-Host "   Linux system dependencies (Ubuntu/Debian example) needed first:" -ForegroundColor Yellow
Write-Host "     sudo apt update" -ForegroundColor Cyan
Write-Host "     sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev \" -ForegroundColor Cyan
Write-Host "         libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev \" -ForegroundColor Cyan
Write-Host "         libjavascriptcoregtk-4.1-dev" -ForegroundColor Cyan
Write-Host ""
Write-Host "==> See scripts/build-linux.sh for the full build steps."
Stop-Transcript | Out-Null
exit 0
