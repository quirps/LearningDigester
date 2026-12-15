param(
    [switch]$NoBundle
)

$ErrorActionPreference = "Stop"
$ScriptDir = $PSScriptRoot
$Repo = (Resolve-Path (Join-Path $ScriptDir "..")).Path
& (Join-Path $ScriptDir "dev-env.ps1") | Out-Host

$tools = Join-Path $Repo ".tools"
$cargo = Join-Path $tools "rust-standalone\bin\cargo.exe"
if (-not (Test-Path -LiteralPath $cargo)) {
    throw "Private Rust toolchain missing at $cargo. Restore .tools or install Rust locally."
}

Push-Location -LiteralPath $Repo
try {
    $npm = Join-Path $tools "node\npm.cmd"
    $args = if ($NoBundle) { @("run", "tauri", "--", "build", "--no-bundle") } else { @("run", "desktop:build:nsis") }
    & $npm @args
    if ($LASTEXITCODE -ne 0) { throw "Desktop build failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}
