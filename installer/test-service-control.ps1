# Service control and log masking checks against a fake service: nothing on the machine is modified.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1')

function Assert-Equal($Actual, $Expected) {
    if ($Actual -cne $Expected) { throw "Expected '$Expected', got '$Actual'." }
}

# Fake service: $script:states holds what Get-Service reports, one entry per call.
function Get-Service {
    param($Name, $ErrorAction)
    $state = $script:states[0]
    if ($script:states.Count -gt 1) { $script:states = @($script:states[1..($script:states.Count - 1)]) }
    if ($state -eq 'Absent') { return $null }
    return [pscustomobject]@{ Status = $state }
}
function Start-Sleep { param($Seconds) }

$work = Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $calls = Join-Path $work 'calls.txt'
    $exe = Join-Path $work 'fake-winsw.ps1'
    Set-Content -Path $exe -Value @"
Add-Content -Path '$calls' -Value `$args[0]
if (`$args[0] -eq 'install' -and @(Get-Content '$calls' | Where-Object { `$_ -eq 'install' }).Count -lt 3) { exit 1073 }
exit 0
"@

    # The service is only unregistered once it has really stopped.
    $script:states = @('Running', 'StopPending', 'StopPending', 'Stopped', 'Stopped', 'Absent')
    Remove-TaskmasterService -ExePath $exe
    Assert-Equal ((Get-Content $calls) -join ',') 'stop,uninstall'

    # A service that never stops is reported, and never uninstalled.
    Remove-Item $calls
    $script:states = @('StopPending')
    $failed = $false
    try { Remove-TaskmasterService -ExePath $exe -TimeoutSeconds 0 } catch { $failed = $true }
    if (-not $failed) { throw 'A service that does not stop must be an error.' }
    if (Test-Path $calls) { throw 'A service that does not stop must not be uninstalled.' }

    # Registration is retried while the previous one is being released.
    Register-TaskmasterService -ExePath $exe -DelaySeconds 0
    Assert-Equal ((Get-Content $calls) -join ',') 'install,install,install'

    # Secrets are masked in the transcript header; empty values and other lines are kept.
    $line = 'Host Application: powershell.exe -File D:\T\orchestrate-install.ps1 -Port 3000 -PostgresPassword ex@mple -PostgresAdminUser postgres -PostgresAdminPassword other-1 -RedisMode Existing'
    $masked = 'Host Application: powershell.exe -File D:\T\orchestrate-install.ps1 -Port 3000 -PostgresPassword ******** -PostgresAdminUser postgres -PostgresAdminPassword ******** -RedisMode Existing'
    Assert-Equal (Hide-TaskmasterCommandLineSecrets $line) $masked
    Assert-Equal (Hide-TaskmasterCommandLineSecrets $masked) $masked
    $empty = 'Host Application: powershell.exe -File D:\T\orchestrate-install.ps1 -PostgresPassword  -PostgresAdminUser postgres -PostgresAdminPassword  -RedisMode Existing'
    Assert-Equal (Hide-TaskmasterCommandLineSecrets $empty) $empty
    Assert-Equal (Hide-TaskmasterCommandLineSecrets 'orchestrate-install.ps1 -ExistingDatabaseUrl postgresql://a:b@h/db') 'orchestrate-install.ps1 -ExistingDatabaseUrl ********'
    Assert-Equal (Hide-TaskmasterCommandLineSecrets '') ''
    Assert-Equal (Hide-TaskmasterCommandLineSecrets 'orchestrate-install.ps1 -PostgresPassword a b -cd e -RedisMode Existing') 'orchestrate-install.ps1 -PostgresPassword ******** -RedisMode Existing'

    $log = Join-Path $work 'install.log'
    Set-Content -Path $log -Value @($line, '', '==> Prerequis OK.') -Encoding UTF8
    Protect-TaskmasterLog -Path $log
    Assert-Equal ((Get-Content $log) -join '|') "$masked||==> Prerequis OK."

    # A real transcript stays readable once rewritten, and can still be appended to.
    $transcript = Join-Path $work 'transcript.log'
    Start-Transcript -Path $transcript | Out-Null
    Write-Host $line
    Stop-Transcript | Out-Null
    Protect-TaskmasterLog -Path $transcript
    Start-Transcript -Path $transcript -Append | Out-Null
    Write-Host 'second run'
    Stop-Transcript | Out-Null
    $content = Get-Content -Path $transcript -Raw
    if ($content.Contains('ex@mple') -or $content.Contains([string][char]0)) { throw 'The rewritten transcript is garbled or still holds a secret.' }
    if (-not ($content.Contains($masked) -and $content.Contains('second run'))) { throw 'The rewritten transcript lost lines.' }
} finally {
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host 'Service control and log masking checks passed.'
exit 0
