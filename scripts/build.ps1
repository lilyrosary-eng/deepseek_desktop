# DeepSeek desktop - unified packaging entry (run on Windows)
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1 windows   # build nsis locally
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1 linux     # prints Linux build steps
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1 macos     # prints macOS build steps
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1           # default: windows
#
# Notes:
#   - windows target builds nsis directly via build-windows.ps1.
#   - linux / macos targets run on Windows and only print the commands to run
#     on the corresponding platform (Linux bundles need a Linux env; macOS bundles
#     need a Mac). They do NOT call WSL automatically.

param(
    [Parameter(Position = 0)]
    [ValidateSet("windows", "linux", "macos")]
    [string]$Target = "windows"
)

$ErrorActionPreference = "Stop"
$ROOT = Resolve-Path "$PSScriptRoot/.."
$SCRIPTS = Resolve-Path "$PSScriptRoot"

# Log: dispatch entry log goes to the matching platform category folder
# (detailed build logs are written by each sub-script). Use the same
# capitalized folder names as the per-platform scripts (Windows/Linux/Mac).
$Category = switch ($Target) { "windows" { "Windows" } "linux" { "Linux" } "macos" { "Mac" } }
$LOG_DIR = Join-Path $SCRIPTS ("logs/" + $Category)
if (-not (Test-Path $LOG_DIR)) { New-Item -ItemType Directory -Path $LOG_DIR -Force | Out-Null }
$LOG_FILE = Join-Path $LOG_DIR ("dispatch-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
Start-Transcript -Path $LOG_FILE -Append | Out-Null
Write-Host "==> Dispatch log: $LOG_FILE"

switch ($Target) {
    "windows" {
        Write-Host "==> [windows] local PowerShell build"
        & "$SCRIPTS/build-windows.ps1"
    }
    "linux" {
        Write-Host "==> [linux] delegating to build-linux.ps1 (prints Linux build steps)"
        & "$SCRIPTS/build-linux.ps1"
    }
    "macos" {
        Write-Host "==> [macos] delegating to build-macos.ps1 (prints macOS build steps)"
        & "$SCRIPTS/build-macos.ps1"
    }
}
Stop-Transcript | Out-Null
