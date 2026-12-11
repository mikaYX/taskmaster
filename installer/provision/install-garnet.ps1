<#
.SYNOPSIS
  Installs (or reinstalls) the TaskmasterCache service, running the Garnet
  files shipped in the MSI. Memurai, if present, is stopped and disabled by
  the caller beforehand: it holds the same port.

.NOTES
  Cannot be executed/verified in a Linux container - requires Windows.
#>
param(
    [Parameter(Mandatory)] [string] $ServiceDir,
    [Parameter(Mandatory)] [string] $GarnetDir,
    [string] $DataDir = 'C:\ProgramData\Taskmaster',
    [int] $Port = 6379
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\common\Taskmaster.Common.ps1')

$exePath = Join-Path $ServiceDir 'garnet-service.exe'
$xmlPath = Join-Path $ServiceDir 'garnet-service.xml'
$serverPath = Join-Path $GarnetDir 'GarnetServer.exe'
foreach ($required in @($exePath, $xmlPath, $serverPath, (Join-Path $GarnetDir 'garnet.conf'))) {
    if (-not (Test-Path $required)) { throw "Fichier du cache Taskmaster introuvable : $required" }
}

Write-Stage 'Installation du cache Taskmaster (service TaskmasterCache)...'
# Windows refuses to stop a service while one that depends on it is running.
# The caller re-installs and starts Taskmaster right afterwards.
if ((Get-TaskmasterServiceStatus) -eq 'Running') {
    Stop-Service -Name 'Taskmaster' -Force
}
Remove-TaskmasterService -ExePath $exePath -Name 'TaskmasterCache'
try {
    Wait-ForTcpPortFree -Port $Port -TimeoutSeconds 30
} catch {
    throw "Le port $Port est deja utilise par un autre programme. Arretez-le, ou relancez avec REDIS_MODE=Existing pour utiliser ce serveur Redis."
}

if ($Port -ne 6379) {
    $xml = Get-Content -Path $xmlPath -Raw
    Set-Content -Path $xmlPath -Value ($xml -replace '--port \d+', "--port $Port") -Encoding UTF8
}

# LocalService (SID S-1-5-19, whatever the Windows language): the cache needs
# to read its program files and to write its data and logs, nothing else.
$cacheDir = Join-Path $DataDir 'cache'
$logsDir = Join-Path $DataDir 'logs'
New-Item -ItemType Directory -Path $cacheDir, $logsDir -Force | Out-Null
& icacls.exe $cacheDir /grant '*S-1-5-19:(OI)(CI)M' /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Impossible de donner les droits d'ecriture sur $cacheDir" }
& icacls.exe $logsDir /grant '*S-1-5-19:(OI)(CI)M' /Q | Out-Null
foreach ($dir in @($GarnetDir, $ServiceDir)) {
    & icacls.exe $dir /grant '*S-1-5-19:(OI)(CI)RX' /Q | Out-Null
}

Register-TaskmasterService -ExePath $exePath
& sc.exe config TaskmasterCache start= auto | Out-Null
& sc.exe config TaskmasterCache obj= 'NT AUTHORITY\LocalService' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Impossible de configurer le compte du service TaskmasterCache.' }

& $exePath start | Out-Host
Wait-ForTcpPort -ComputerName '127.0.0.1' -Port $Port -TimeoutSeconds 60 -Label 'Cache Taskmaster'
if (-not (Test-RedisPingable -ComputerName '127.0.0.1' -Port $Port)) {
    throw "Le cache Taskmaster ne repond pas sur le port $Port. Consultez $logsDir\garnet-service.err.log et garnet-service.out.log."
}
Write-Stage 'Cache Taskmaster pret.'
