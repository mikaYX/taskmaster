# Which cache an install or upgrade ends up using. Pure decision: nothing on the machine is touched.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1')

function Assert-Mode([string] $Case, [hashtable] $Inputs, [string] $Expected) {
    $actual = Resolve-RedisMode @Inputs
    if ($actual -cne $Expected) { throw "$Case : expected '$Expected', got '$actual'." }
}
function Assert-Fails([string] $Case, [hashtable] $Inputs) {
    try { Resolve-RedisMode @Inputs | Out-Null } catch { return }
    throw "$Case : expected an error."
}

$local = 'redis://127.0.0.1:6379'
Assert-Mode 'fresh server' @{ RedisUrl = $local } 'Bundled'
Assert-Mode 'upgrade with Memurai' @{ RedisUrl = 'redis://localhost:6379'; HasMemurai = $true; PortInUse = $true } 'Bundled'
Assert-Mode 'upgrade with stopped Memurai' @{ RedisUrl = 'redis://localhost:6379'; HasMemurai = $true } 'Bundled'
Assert-Mode 'upgrade with the bundled cache' @{ RedisUrl = $local; Saved = 'bundled'; HasBundledService = $true; PortInUse = $true } 'Bundled'
Assert-Mode 'remote server' @{ RedisUrl = 'redis://cache.local:6379'; HasMemurai = $true } 'Existing'
Assert-Mode 'another local server' @{ RedisUrl = $local; PortInUse = $true } 'Existing'
Assert-Mode 'local server with a password' @{ RedisUrl = 'redis://:secret@127.0.0.1:6379'; HasMemurai = $true } 'Existing'
Assert-Mode 'TLS server' @{ RedisUrl = 'rediss://127.0.0.1:6379' } 'Existing'
Assert-Mode 'kept choice' @{ RedisUrl = $local; Saved = 'existing'; HasMemurai = $true } 'Existing'
Assert-Mode 'asked: existing' @{ RedisUrl = $local; Requested = 'Existing'; HasMemurai = $true } 'Existing'
Assert-Mode 'asked: bundled over a saved choice' @{ RedisUrl = $local; Requested = 'Bundled'; Saved = 'existing' } 'Bundled'
Assert-Fails 'asked: bundled for a remote server' @{ RedisUrl = 'redis://cache.local:6379'; Requested = 'Bundled' }

$work = Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
try {
    New-Item -ItemType Directory -Path $work | Out-Null
    $envFile = Join-Path $work '.env'
    Set-Content -Path $envFile -Value @('PORT=3000', 'AUTH_SECRET=a=b') -Encoding UTF8
    Set-EnvFileValue -Path $envFile -Key 'TASKMASTER_REDIS_MODE' -Value 'bundled'
    Set-EnvFileValue -Path $envFile -Key 'TASKMASTER_REDIS_MODE' -Value 'existing'
    $values = Read-EnvFile -Path $envFile
    if ($values['TASKMASTER_REDIS_MODE'] -cne 'existing' -or $values['AUTH_SECRET'] -cne 'a=b' -or $values['PORT'] -cne '3000') {
        throw 'Set-EnvFileValue must replace its own line and keep the others.'
    }
    if (@(Get-Content $envFile).Count -ne 3) { throw 'Set-EnvFileValue must not duplicate lines.' }
} finally {
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
# A failed switch: fake services, recorded calls. Same order Windows imposes.
$script:calls = @()
$script:services = @{ Taskmaster = 'Running'; TaskmasterCache = 'Running'; Memurai = 'Stopped' }
function Get-TaskmasterServiceStatus { param([string] $Name = 'Taskmaster') return $script:services[$Name] }
function Stop-Service { param($Name, [switch] $Force) $script:calls += "stop $Name"; $script:services[$Name] = 'Stopped' }
function Start-Service { param($Name) $script:calls += "start $Name" }
function Set-Service { param($Name, $StartupType) $script:calls += "set $Name $StartupType" }
function sc.exe { $script:calls += "sc $($args -join ' ')" }
function Remove-TaskmasterService {
    param($ExePath, [string] $Name)
    if ($script:services['Taskmaster'] -ne 'Stopped') { throw 'Taskmaster still depends on the cache: Windows would refuse to stop it.' }
    $script:calls += "remove $Name"
}

Undo-CacheSwitch -ServiceDir 'svc' -Dependencies @() -MemuraiStartType 'AutomaticDelayedStart'
$expected = 'stop Taskmaster,remove TaskmasterCache,sc config Taskmaster depend= /,set Memurai Automatic,start Memurai'
if (($script:calls -join ',') -cne $expected) { throw "Undo: expected '$expected', got '$($script:calls -join ',')'." }

# Fresh install: Taskmaster already removed, nothing to give back.
$script:calls = @()
$script:services = @{ TaskmasterCache = 'Running' }
function Remove-TaskmasterService { param($ExePath, [string] $Name) $script:calls += "remove $Name" }
Undo-CacheSwitch -ServiceDir 'svc'
if (($script:calls -join ',') -cne 'remove TaskmasterCache') { throw "Fresh undo: got '$($script:calls -join ',')'." }

Write-Host 'Cache mode checks passed.' 
exit 0
