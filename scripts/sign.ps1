# Optional Windows code-signing hook for Tauri.
#
# Tauri invokes this via `bundle.windows.signCommand` with `%1` replaced by the
# path of the binary/installer to sign. It is a no-op when no certificate is
# configured, so local/dev builds work without a code-signing cert.
#
# Required environment variables to actually sign:
#   CERTIFICATE_THUMBPRINT - SHA1 thumbprint of the installed signing cert
# Optional:
#   SIGNTOOL_PATH          - full path to signtool.exe (auto-detected if unset)
#   TIMESTAMP_URL          - RFC 3161 timestamp server (default DigiCert)
param(
    [Parameter(Mandatory = $true)]
    [string]$BinaryPath
)

$ErrorActionPreference = 'Stop'

$thumbprint = $env:CERTIFICATE_THUMBPRINT
if (-not $thumbprint) {
    Write-Host "sign.ps1: CERTIFICATE_THUMBPRINT not set, skipping signing: $BinaryPath"
    exit 0
}

# Locate signtool.exe
$signtool = $env:SIGNTOOL_PATH
if (-not $signtool) {
    $cmd = Get-Command signtool -ErrorAction SilentlyContinue
    if ($cmd) {
        $signtool = $cmd.Source
    } else {
        $kitRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
        $found = Get-ChildItem $kitRoot -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
            Sort-Object FullName -Descending |
            Select-Object -First 1
        if ($found) {
            $signtool = $found.FullName
        }
    }
}

if (-not $signtool -or -not (Test-Path $signtool)) {
    throw "sign.ps1: signtool.exe not found (set SIGNTOOL_PATH or install Windows SDK)"
}

$timestampUrl = if ($env:TIMESTAMP_URL) { $env:TIMESTAMP_URL } else { 'http://timestamp.digicert.com' }

Write-Host "sign.ps1: signing $BinaryPath with thumbprint $thumbprint"
& $signtool sign /fd SHA256 /sha1 $thumbprint /tr $timestampUrl /td SHA256 $BinaryPath
if ($LASTEXITCODE -ne 0) {
    throw "sign.ps1: signtool failed with exit code $LASTEXITCODE"
}
