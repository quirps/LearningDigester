$ScriptDir = $PSScriptRoot
$Repo = (Resolve-Path (Join-Path $ScriptDir "..")).Path
$Tools = Join-Path $Repo ".tools"

if (-not (Test-Path -LiteralPath $Tools)) {
    Write-Output "No private .tools directory found at $Tools"
    return
}

$env:LD_TOOLS = $Tools
$env:CARGO_HOME = Join-Path $Tools "rust\cargo-home"
$env:PATH = @(
    (Join-Path $Tools "node"),
    (Join-Path $Tools "rust-standalone\bin"),
    (Join-Path $Tools "mingw\bin"),
    $env:PATH
) -join ";"

Write-Output "Learning Digester private tools loaded from $Tools"
Write-Output "node: $(Join-Path $Tools 'node\node.exe')"
if (Test-Path -LiteralPath (Join-Path $Tools "rust-standalone\bin\rustc.exe")) {
    Write-Output "rustc: $(Join-Path $Tools 'rust-standalone\bin\rustc.exe')"
}
Write-Output "CARGO_HOME: $env:CARGO_HOME"
