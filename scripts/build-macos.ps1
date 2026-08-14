# DeepSeek desktop - macOS packaging (triggered from Windows)
# Usage: in repo root run  powershell -ExecutionPolicy Bypass -File scripts/build-macos.ps1
# Note:
#   macOS .app / .dmg must be built on a macOS system (needs Xcode CLI tools and
#   macOS signing/notarization environment). Windows and WSL cannot produce a
#   usable native macOS bundle. This script only prints the commands to run on a Mac.
#
# Mac prerequisites:
#   - Install Xcode command line tools: xcode-select --install
#   - macOS 10.15 or later
#   - Without an Apple Developer account, tauri.conf.json signingIdentity is set to
#     "-" for temporary self-signing so the app opens locally; for distribution use
#     proper signing + notarization.

$ErrorActionPreference = "Stop"

# Log: redirect to scripts/logs/Mac/, timestamped, also shown on console
$SCRIPT_DIR = Split-Path -Parent $MyInvocation.MyCommand.Path
$LOG_DIR = Join-Path $SCRIPT_DIR "logs/Mac"
if (-not (Test-Path $LOG_DIR)) { New-Item -ItemType Directory -Path $LOG_DIR -Force | Out-Null }
$LOG_FILE = Join-Path $LOG_DIR ("build-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
Start-Transcript -Path $LOG_FILE -Append | Out-Null
Write-Host "==> Log file: $LOG_FILE"

Write-Host "==> macOS bundles cannot be built on Windows. Run the following on a Mac:" -ForegroundColor Yellow
Write-Host ""
Write-Host "   cd <repo root>" -ForegroundColor Cyan
Write-Host "   bash scripts/build-macos.sh" -ForegroundColor Cyan
Write-Host ""
Write-Host "   For a universal binary (Apple Silicon + Intel):" -ForegroundColor Yellow
Write-Host "   pnpm tauri build --target universal-apple-darwin --bundles app,dmg" -ForegroundColor Cyan
Write-Host ""
Write-Host "   Mac prerequisite: xcode-select --install (and macOS >= 10.15)" -ForegroundColor Yellow
Stop-Transcript | Out-Null
exit 0
