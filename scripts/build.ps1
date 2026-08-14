# DeepSeek desktop - unified packaging entry (run on Windows)
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1 windows   # build nsis locally
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1 linux     # via WSL2 -> build-linux.sh
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1 macos     # via WSL2 -> build-macos.sh
#   powershell -ExecutionPolicy Bypass -File scripts/build.ps1           # default: windows
#
# Notes:
#   - windows target builds nsis directly via build-windows.ps1.
#   - linux / macos targets require WSL2 installed and initialized (wsl --install),
#     with the matching platform build deps and pnpm/node configured inside WSL.
#     Building macOS bundles inside WSL needs a macOS cross toolchain and is usually
#     done on a real Mac instead.

param(
    [Parameter(Position = 0)]
    [ValidateSet("windows", "linux", "macos")]
    [string]$Target = "windows"
)

$ErrorActionPreference = "Stop"
$ROOT = Resolve-Path "$PSScriptRoot/.."
$SCRIPTS = Resolve-Path "$PSScriptRoot"

# Log: dispatch entry log goes to the matching platform category folder
# (detailed build logs are written by each sub-script)
$LOG_DIR = Join-Path $SCRIPTS ("logs/" + $Target)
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
        $WSL_ROOT = (wsl wslpath -u "$ROOT" 2>$null).Trim()
        Write-Host "==> [linux] calling build-linux.sh via WSL2"
        wsl -- bash -c "cd '$WSL_ROOT' && bash scripts/build-linux.sh"
    }
    "macos" {
        $WSL_ROOT = (wsl wslpath -u "$ROOT" 2>$null).Trim()
        Write-Host "==> [macos] calling build-macos.sh via WSL2"
        Write-Host "    Note: building macOS bundles inside WSL needs a macOS cross toolchain; a real Mac is recommended" -ForegroundColor Yellow
        wsl -- bash -c "cd '$WSL_ROOT' && bash scripts/build-macos.sh"
    }
}
Stop-Transcript | Out-Null
