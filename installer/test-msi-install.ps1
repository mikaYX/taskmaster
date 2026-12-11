#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Installs the built MSI silently, repairs it while orphaned processes hold its
  files, then uninstalls it. For a DISPOSABLE machine only (CI runner, test VM):
  it installs Taskmaster for real and creates its database.

.NOTES
  Needs a local PostgreSQL (13 or later) whose "postgres" password is
  -PostgresAdminPassword. The default matches the GitHub Windows runners.
#>
param(
    [string] $MsiPath,
    [string] $PostgresAdminPassword = 'root'
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1')
Assert-WindowsX64

if (Get-TaskmasterServiceStatus) { throw 'Taskmaster is already installed here: run this on a disposable machine.' }
if (-not $MsiPath) {
    $MsiPath = (Get-ChildItem (Join-Path $PSScriptRoot '..\dist-installer\*.msi') | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
}
$MsiPath = (Resolve-Path $MsiPath).Path

function Assert-That([bool] $Condition, [string] $Message) {
    if (-not $Condition) { throw "Check failed: $Message" }
}

$postgres = Get-Service -Name 'postgresql*' | Select-Object -First 1
Assert-That ($null -ne $postgres) 'a PostgreSQL service exists'
Set-Service -Name $postgres.Name -StartupType Manual
Start-Service -Name $postgres.Name

$work = Join-Path $env:RUNNER_TEMP 'taskmaster-msi-test'
New-Item -ItemType Directory -Path $work -Force | Out-Null
$appPassword = 'Msi-Test-Passw0rd-7391'
$root = Join-Path $env:ProgramFiles 'Taskmaster'
$installLog = 'C:\ProgramData\Taskmaster\logs\install.log'

function Invoke-Msi([string] $Name, [string[]] $Arguments) {
    $log = Join-Path $work "$Name.log"
    Write-Host "==> msiexec: $Name"
    $process = Start-Process msiexec.exe -ArgumentList ($Arguments + @('/qn', '/norestart', '/l*v', "`"$log`"")) -Wait -PassThru
    Assert-That ($process.ExitCode -eq 0) "$Name exits with 0 (got $($process.ExitCode))"
    Assert-That (-not (Select-String -Path $log -SimpleMatch $appPassword -Quiet)) "$Name keeps the password out of the MSI log"
}

function Assert-Running {
    foreach ($name in @('Taskmaster', 'TaskmasterCache')) {
        Assert-That ((Get-TaskmasterServiceStatus -Name $name) -eq 'Running') "service $name is running"
    }
    $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 15
    Assert-That ($response.StatusCode -eq 200) 'GET /api/health answers 200'
}

try {
    Invoke-Msi 'install' @('/i', "`"$MsiPath`"", "POSTGRES_DB_PASSWORD=$appPassword", "POSTGRES_ADMIN_PASSWORD=$PostgresAdminPassword")
    Assert-Running

    # Orphans as left by a failed attempt: same programs, outside any service.
    $leftover = Join-Path $root 'app\node_modules\leftover'
    New-Item -ItemType Directory -Path $leftover -Force | Out-Null
    $nodeExe = Join-Path $root 'runtime\node\node.exe'
    Copy-Item $nodeExe $leftover
    $orphans = @($nodeExe, (Join-Path $leftover 'node.exe')) | ForEach-Object {
        Start-Process -FilePath $_ -ArgumentList '-e', '"setInterval(()=>{},1000)"' -PassThru -WindowStyle Hidden
    }
    Start-Sleep -Seconds 2

    Invoke-Msi 'repair' @('/fvomus', "`"$MsiPath`"")
    foreach ($orphan in $orphans) { Assert-That $orphan.HasExited "orphan $($orphan.Id) is stopped" }
    Assert-That (-not (Test-Path $leftover)) 'the application folder was emptied before extraction'
    Assert-Running
    Assert-That (-not (Select-String -Path $installLog -SimpleMatch $appPassword -Quiet)) 'install.log has no password'

    $orphan = Start-Process -FilePath $nodeExe -ArgumentList '-e', '"setInterval(()=>{},1000)"' -PassThru -WindowStyle Hidden
    Invoke-Msi 'uninstall' @('/x', "`"$MsiPath`"")
    Assert-That $orphan.HasExited 'uninstall stops the orphan'
    Assert-That (-not (Get-TaskmasterServiceStatus)) 'the service is gone'
    Assert-That (-not (Test-Path $nodeExe)) 'the program files are gone'
    Write-Host 'MSI install, repair and uninstall checks passed.'
} catch {
    Get-Content $installLog -Tail 60 -ErrorAction SilentlyContinue
    Get-ChildItem $work -Filter *.log | ForEach-Object {
        Write-Host "----- $($_.Name)"
        Select-String -Path $_.FullName -Pattern 'Return value 3' -Context 40, 2 | Out-Host
    }
    throw
}
exit 0
