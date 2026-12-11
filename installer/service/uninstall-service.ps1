#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Stops and removes the Taskmaster Windows services (application, then its
  cache). Never touches ProgramData\Taskmaster (config/data/uploads/backups/
  logs/cache), PostgreSQL or an existing Redis server - those survive a default
  uninstall by design. Invoked by the MSI's uninstall custom action.

.NOTES
  Cannot be executed/verified in this environment - requires a real Windows
  Server 2019 x64 host. See docs/windows-server-2019-local.md.
#>
param(
    [string] $ServiceDir = 'C:\Program Files\Taskmaster\service'
)

. (Join-Path $PSScriptRoot '..\common\Taskmaster.Common.ps1')

if (Get-TaskmasterServiceStatus) {
    Write-Stage 'Arret et suppression du service Taskmaster...'
    Remove-TaskmasterService -ExePath (Join-Path $ServiceDir 'taskmaster-service.exe')
}

if (Get-TaskmasterServiceStatus -Name 'TaskmasterCache') {
    Write-Stage 'Arret et suppression du service TaskmasterCache...'
    Remove-TaskmasterService -ExePath (Join-Path $ServiceDir 'garnet-service.exe') -Name 'TaskmasterCache'
}

Write-Stage 'Services Taskmaster supprimes (ProgramData conserve).'
