#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Records the Redis server managed by someone else that Taskmaster will use
  (REDIS_MODE=Existing). The cache shipped with Taskmaster is installed by
  install-garnet.ps1 instead.

.OUTPUTS
  Hashtable: @{ RedisUrl = '...' }
#>
param(
    [Parameter(Mandatory)] [string] $ExistingRedisUrl
)

. (Join-Path $PSScriptRoot '..\common\Taskmaster.Common.ps1')
Assert-WindowsX64

Write-Stage 'Utilisation du serveur Redis-compatible existant.'
return @{ RedisUrl = $ExistingRedisUrl }
