param(
    [switch]$DebugPort
)

$ErrorActionPreference = "Stop"
$ScriptDir = $PSScriptRoot
$Repo = (Resolve-Path (Join-Path $ScriptDir "..")).Path
& (Join-Path $ScriptDir "dev-env.ps1") | Out-Host

$exe = Join-Path $Repo "src-tauri\target\release\learning-digester.exe"
if (-not (Test-Path -LiteralPath $exe)) {
    throw "Desktop build not found at $exe. Run scripts\build-desktop.ps1 first."
}

if ($DebugPort) {
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$DebugPort"
}

$process = Start-Process -FilePath $exe -WorkingDirectory $Repo -PassThru
Write-Output ("Learning Digester started (pid " + $process.Id + "). The Rust backend reads DEEPSEEK_API_KEY / OPENROUTER_API_KEY from the environment or .env in " + $Repo + ".")
