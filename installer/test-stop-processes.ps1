#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Extraction with leftover processes still running from the install folder, the
  cause of MSI error 1722 on an upgrade. Real processes, throwaway folder. For a
  disposable machine (CI runner, test VM): it refuses to run beside Taskmaster.

.NOTES
  Needs Node.js.
#>
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1')
Assert-WindowsX64

foreach ($name in @('Taskmaster', 'TaskmasterCache')) {
    if (Get-TaskmasterServiceStatus -Name $name) { throw "$name is installed here: run this on a disposable machine." }
}

function Assert-That([bool] $Condition, [string] $Message) {
    if (-not $Condition) { throw "Check failed: $Message" }
}

# A long path: process executable paths are never reported in 8.3 form.
$base = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { Join-Path $env:LOCALAPPDATA 'Temp' }
$work = Join-Path $base 'taskmaster stop test'
$root = Join-Path $work 'Taskmaster'
$app = Join-Path $root 'app'
$log = Join-Path $work 'install.log'
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue

$node = (Get-Command node.exe).Source
$started = @()
function Start-Leftover([string] $Folder) {
    New-Item -ItemType Directory -Path $Folder -Force | Out-Null
    $exe = Join-Path $Folder 'node.exe'
    Copy-Item $node $exe
    $process = Start-Process -FilePath $exe -ArgumentList '-e', '"setInterval(()=>{},1000)"' -PassThru -WindowStyle Hidden
    $script:started += $process
    return $process
}

function New-AppArchive {
    $content = Join-Path $work 'content'
    New-Item -ItemType Directory -Path (Join-Path $content 'dist') -Force | Out-Null
    Set-Content -Path (Join-Path $content 'dist\main.js') -Value 'new version'
    New-Item -ItemType Directory -Path $app -Force | Out-Null
    & tar.exe -a -c -f (Join-Path $app 'app.zip') -C $content dist
    Assert-That ($LASTEXITCODE -eq 0) 'test archive created'
}

function Invoke-Extraction {
    # The doubled backslash reaches the script as the single trailing one the MSI passes.
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'expand-staged-archive.ps1') `
        -ArchivePath (Join-Path $app 'app.zip') -DestinationDir "$app\\" -InstallRoot "$root\." -LogPath $log | Out-Host
    return $LASTEXITCODE
}

try {
    New-AppArchive
    $inApp = Start-Leftover (Join-Path $app 'node_modules\native')
    $inRuntime = Start-Leftover (Join-Path $root 'runtime\node')
    $notShipped = Start-Leftover (Join-Path $root 'tools')
    $sibling = Start-Leftover (Join-Path $work 'Taskmaster-other\app')
    Start-Sleep -Seconds 2

    Assert-That ((Invoke-Extraction) -eq 0) 'extraction succeeds despite the leftover processes'
    Assert-That (Test-Path (Join-Path $app 'dist\main.js')) 'the new files are there'
    Assert-That (-not (Test-Path (Join-Path $app 'node_modules'))) 'the previous files are gone'
    Assert-That $inApp.HasExited 'the process running from app\ is stopped'
    Assert-That $inRuntime.HasExited 'the process running from runtime\ is stopped'
    Assert-That (-not $notShipped.HasExited) 'a folder Taskmaster does not ship is left alone'
    Assert-That (-not $sibling.HasExited) 'a neighbouring folder is left alone'
    Assert-That ([bool](Select-String -Path $log -Pattern "Arret du processus node.exe" -Quiet)) 'the stop is logged'

    # A file held by a program that is not Taskmaster's: fail with its name in the log.
    New-AppArchive
    $held = Join-Path $app 'held.txt'
    $stream = [System.IO.File]::Open($held, 'Create', 'Write', 'None')
    try {
        Assert-That ((Invoke-Extraction) -ne 0) 'extraction fails on a file held elsewhere'
    } finally {
        $stream.Dispose()
    }
    Assert-That ([bool](Select-String -Path $log -Pattern "ECHEC DE L'EXTRACTION.*held\.txt" -Quiet)) 'the held file is named in the log'
    Write-Host 'Leftover process checks passed.'
} catch {
    Get-Content $log -ErrorAction SilentlyContinue
    throw
} finally {
    $started | Where-Object { -not $_.HasExited } | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
exit 0
