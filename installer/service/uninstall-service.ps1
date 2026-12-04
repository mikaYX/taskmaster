#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Stops and removes the Taskmaster Windows Service only. Never touches
  ProgramData\Taskmaster (config/data/uploads/backups/logs), PostgreSQL, or
  Memurai - those survive a default uninstall by design. Invoked by the MSI's
  uninstall custom action.

.NOTES
  Cannot be executed/verified in this environment - requires a real Windows
  Server 2019 x64 host. See docs/windows-server-2019-local.md.
#>
param(
    [string] $ServiceDir = 'C:\Program Files\Taskmaster\service'
)

. (Join-Path $PSScriptRoot '..\common\Taskmaster.Common.ps1')

$exePath = Join-Path $ServiceDir 'taskmaster-service.exe'

if (-not (Get-TaskmasterServiceStatus)) {
    Write-Stage 'Service Taskmaster deja absent, rien a faire.'
    exit 0
}

Write-Stage 'Arret et suppression du service Taskmaster...'
Remove-TaskmasterService -ExePath $exePath

Write-Stage 'Service Taskmaster supprime (ProgramData conserve).'
