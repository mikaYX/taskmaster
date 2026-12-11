#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Installs the real TaskmasterCache service from a layout identical to the
  MSI's, runs the Redis compatibility tests against it, restarts it to check
  that data survives, then removes it. For a disposable machine (CI runner, test
  VM): it writes under C:\ProgramData\Taskmaster.

.NOTES
  Needs Node.js, the repository dependencies and port 6379 free.
#>
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1')
Assert-WindowsX64

if (Get-TaskmasterServiceStatus -Name 'TaskmasterCache') {
    throw 'TaskmasterCache is already installed here: run this on a disposable machine.'
}

$root = Join-Path ([System.IO.Path]::GetTempPath()) 'taskmaster-garnet-test'
$serviceDir = Join-Path $root 'service'
Remove-Item $root -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $serviceDir -Force | Out-Null

& (Join-Path $PSScriptRoot 'fetch-garnet.ps1') -Destination (Join-Path $root 'garnet')
$winsw = Join-Path $serviceDir 'garnet-service.exe'
Invoke-WebRequest -Uri 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe' -OutFile $winsw -UseBasicParsing
Assert-FileHash -Path $winsw -ExpectedSha256 '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da'
Copy-Item (Join-Path $PSScriptRoot 'garnet\garnet-service.xml') $serviceDir

try {
    & (Join-Path $PSScriptRoot 'provision\install-garnet.ps1') -ServiceDir $serviceDir -GarnetDir (Join-Path $root 'garnet')

    $account = (Get-CimInstance Win32_Service -Filter "Name='TaskmasterCache'").StartName
    if ($account -ne 'NT AUTHORITY\LocalService') { throw "TaskmasterCache runs as '$account', not LocalService." }

    $env:TASKMASTER_REDIS_TEST_URL = 'redis://127.0.0.1:6379'
    Push-Location (Join-Path $PSScriptRoot '..')
    try {
        & npm -w backend run test:redis
        if ($LASTEXITCODE -ne 0) { throw 'Redis compatibility tests failed against Garnet.' }

        $write = "const R=require('ioredis');const r=new R(process.env.TASKMASTER_REDIS_TEST_URL);r.set('compat:restart','kept','EX',600).then(()=>r.quit())"
        $read = "const R=require('ioredis');const r=new R(process.env.TASKMASTER_REDIS_TEST_URL);r.get('compat:restart').then(v=>{console.log(v);return r.quit()})"
        & node -e $write
        Start-Sleep -Seconds 2
        Restart-Service -Name 'TaskmasterCache'
        Wait-ForTcpPort -ComputerName '127.0.0.1' -Port 6379 -TimeoutSeconds 60 -Label 'Cache Taskmaster'
        $kept = & node -e $read
        if ($kept -ne 'kept') { throw "Data lost on restart (got '$kept')." }
    } finally {
        Pop-Location
    }
    Write-Host 'Bundled cache service checks passed.'
} catch {
    Get-Content 'C:\ProgramData\Taskmaster\logs\garnet-service.*.log' -Tail 40 -ErrorAction SilentlyContinue
    throw
} finally {
    Remove-TaskmasterService -ExePath $winsw -Name 'TaskmasterCache'
}
exit 0
