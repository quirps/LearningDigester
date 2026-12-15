[CmdletBinding()]
param(
    [switch]$Force,
    [switch]$DryRun,
    [switch]$KeepRepo
)

$ErrorActionPreference = "Continue"
$ScriptDir = $PSScriptRoot
$Repo = (Resolve-Path (Join-Path $ScriptDir "..")).Path
$Package = Join-Path $Repo "package.json"
if (-not (Test-Path -LiteralPath $Package)) {
    throw "Refusing to run: Learning Digester package.json not found at $Repo"
}
$packageInfo = Get-Content -LiteralPath $Package -Raw | ConvertFrom-Json
if ($packageInfo.name -ne "learning-digester") {
    throw "Refusing to run: package name is '$($packageInfo.name)', expected 'learning-digester'."
}

$Log = Join-Path $env:TEMP "learning-digester-uninstall.log"

function Note([string]$Message) {
    $line = "[" + (Get-Date -Format o) + "] " + $Message
    Write-Output $line
    if (-not $DryRun) {
        Add-Content -LiteralPath $Log -Value $line -ErrorAction SilentlyContinue
    }
}

function Remove-Tree([string]$Path, [string]$Label) {
    if (-not $Path) { return }
    if (Test-Path -LiteralPath $Path) {
        Note ("Remove " + $Label + ": " + $Path)
        if (-not $DryRun) {
            Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Remove-File([string]$Path, [string]$Label) {
    if (-not $Path) { return }
    if (Test-Path -LiteralPath $Path) {
        Note ("Remove " + $Label + ": " + $Path)
        if (-not $DryRun) {
            Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
        }
    }
}

Note ("Learning Digester uninstall root: " + $Repo)
if ($DryRun) { Note "Dry run: no files, processes, or installed apps will be changed." }

if (-not $Force -and -not $DryRun) {
    Write-Output "This permanently deletes Learning Digester: installed desktop app, app data,"
    Write-Output "private toolchain (.tools), node_modules, build output, saved memory, .env, and"
    if (-not $KeepRepo) { Write-Output "the repository folder itself: $Repo" } else { Write-Output "build/developer artifacts (repository kept)." }
    $answer = Read-Host "Type UNINSTALL to continue"
    if ($answer -ne "UNINSTALL") {
        Write-Output "Aborted."
        exit 1
    }
}

Note "Stopping Learning Digester processes"
if (-not $DryRun) {
    $processes = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ProcessId -ne $PID -and (
            $_.Name -eq "learning-digester.exe" -or
            ($_.CommandLine -and (
                $_.CommandLine -like "*LearningDigester*" -or
                $_.CommandLine -like "*com.learningdigester.desktop*" -or
                $_.CommandLine -like "*com.learningdigester.app*"
            ) -and $_.Name -in @("node.exe", "powershell.exe", "cmd.exe", "msedgewebview2.exe", "wscript.exe"))
        )
    }
    foreach ($proc in $processes) {
        Note ("Stop process " + $proc.ProcessId + " (" + $proc.Name + ")")
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
} else {
    Note "Dry run: would stop learning-digester.exe and repo-linked node/powershell/webview processes"
}

Note "Uninstalling desktop app entries"
$uninstallKeys = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
)
foreach ($keyPattern in $uninstallKeys) {
    Get-ItemProperty -Path $keyPattern -ErrorAction SilentlyContinue | Where-Object {
        $_.DisplayName -like "*Learning Digester*"
    } | ForEach-Object {
        $displayName = $_.DisplayName
        $uninstallString = [string]$_.UninstallString
        $installLocation = [string]$_.InstallLocation
        if ($uninstallString) {
            Note ("Found installed app: " + $displayName + " -> " + $uninstallString)
            if (-not $DryRun) {
                $match = [regex]::Match($uninstallString, '^"?(?<exe>[^"]+\.exe)"?\s*(?<args>.*)$')
                if ($match.Success) {
                    $exe = $match.Groups["exe"].Value
                    if (Test-Path -LiteralPath $exe) {
                        Start-Process -FilePath $exe -ArgumentList "/S" -Wait -WindowStyle Hidden -ErrorAction SilentlyContinue
                        Note ("Ran uninstaller: " + $exe)
                    }
                }
            }
        }
        if ($installLocation) { Remove-Tree $installLocation "installed app folder" }
        if ($_.PSPath -and -not $DryRun) {
            Note ("Remove uninstall registry entry: " + $_.PSChildName)
            Remove-Item -LiteralPath $_.PSPath -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

$userDataTargets = @(
    (Join-Path $env:LOCALAPPDATA "com.learningdigester.desktop"),
    (Join-Path $env:LOCALAPPDATA "com.learningdigester.app"),
    (Join-Path $env:APPDATA "com.learningdigester.desktop"),
    (Join-Path $env:APPDATA "com.learningdigester.app"),
    (Join-Path $env:LOCALAPPDATA "Learning Digester"),
    (Join-Path $env:LOCALAPPDATA "Programs\Learning Digester"),
    (Join-Path $env:APPDATA "Learning Digester")
)
foreach ($target in $userDataTargets) {
    Remove-Tree $target "app data / installed files"
}

$shortcutTargets = @(
    (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Learning Digester.lnk"),
    (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup\Learning Digester.lnk"),
    (Join-Path $env:USERPROFILE "Desktop\Learning Digester.lnk")
)
foreach ($target in $shortcutTargets) {
    Remove-File $target "shortcut"
}
$programsDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
if (Test-Path -LiteralPath $programsDir) {
    Get-ChildItem -LiteralPath $programsDir -Recurse -Filter "*Learning Digester*.lnk" -ErrorAction SilentlyContinue | ForEach-Object {
        Remove-File $_.FullName "Start Menu shortcut"
    }
}

$tempTargets = @(
    (Join-Path $env:TEMP "ld-*.log"),
    (Join-Path $env:TEMP "learning-digester*.log"),
    (Join-Path $env:TEMP "ld-*.pid")
)
foreach ($pattern in $tempTargets) {
    Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue | ForEach-Object {
        Remove-File $_.FullName "temp log/pid"
    }
}

Note "Removing developer artifacts"
$artifactTargets = @(
    (Join-Path $Repo ".tools"),
    (Join-Path $Repo "node_modules"),
    (Join-Path $Repo "dist"),
    (Join-Path $Repo "src-tauri\target"),
    (Join-Path $Repo ".ai")
)
foreach ($target in $artifactTargets) {
    Remove-Tree $target "artifact"
}
Remove-File (Join-Path $Repo ".env") "local secret file"

if ($KeepRepo) {
    Note "KeepRepo set: repository folder kept."
    Note "Uninstall complete. If you used the web preview in your own browser profile, clear site data for 127.0.0.1:4173."
    exit 0
}

Note ("Schedule full deletion of repository folder: " + $Repo)
if (-not $DryRun) {
    Set-Location -LiteralPath $env:TEMP
    $command = 'timeout /t 2 /nobreak >nul & rmdir /s /q "' + $Repo + '"'
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", $command -WindowStyle Hidden -ErrorAction SilentlyContinue
} else {
    Note ("Dry run: would delete " + $Repo + " after this script exits")
}

Note "Uninstall complete. Web preview localStorage in a separate browser profile must be cleared manually for 127.0.0.1:4173."
