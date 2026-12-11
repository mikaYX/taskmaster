<#
.SYNOPSIS
  Shared helpers for the Taskmaster Windows installer scripts (service install,
  PostgreSQL/Memurai provisioning, build, test-install, purge).

  Authored for Windows PowerShell 5.1+ / PowerShell 7+. Provisioning and
  service operations require Windows; pure URL helpers can be tested separately. See
  docs/windows-server-2019-local.md for the acceptance checklist that must be
  run there.
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-WindowsX64 {
    <# Refuses to run anywhere except a 64-bit Windows host. #>
    if ($env:OS -ne 'Windows_NT') {
        throw 'This script must run on Windows.'
    }
    if (-not [Environment]::Is64BitOperatingSystem) {
        throw 'This script must run on a 64-bit Windows host.'
    }
    if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64' -and $env:PROCESSOR_ARCHITEW6432 -ne 'AMD64') {
        throw 'This script must run on x64 (AMD64).'
    }
}

function Write-Stage {
    <# Prints a French-language progress line, consistent with the Setup.exe wizard stages. #>
    param(
        [Parameter(Mandatory)] [string] $Message
    )
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Get-TaskmasterServiceStatus {
    <# Status of a service as text, or $null when it is not registered. The handle is released: an open one keeps a deleted service "marked for deletion". #>
    param([string] $Name = 'Taskmaster')
    $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
    if (-not $svc) { return $null }
    $status = "$($svc.Status)"
    if ($svc -is [System.IDisposable]) { $svc.Dispose() }
    return $status
}

function Remove-TaskmasterService {
    <#
      Stops then unregisters the service, waiting for each step to really end.
      WinSW's `stop` returns before the service is stopped; uninstalling at that
      point only marks it for deletion and the following `install` fails with
      error 1073 ("the specified service already exists").
    #>
    param(
        [Parameter(Mandatory)] [string] $ExePath,
        [string] $Name = 'Taskmaster',
        [int] $TimeoutSeconds = 90
    )
    $status = Get-TaskmasterServiceStatus -Name $Name
    if (-not $status) { return }
    $hasExe = Test-Path $ExePath

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ($status -and $status -ne 'Stopped') {
        if ((Get-Date) -ge $deadline) {
            throw "Le service $Name ne s'arrete pas (etat : $status) apres $TimeoutSeconds secondes."
        }
        # 'Running' again means a restart-on-failure fired meanwhile: stop it again.
        if ($status -eq 'Running') {
            if ($hasExe) { & $ExePath stop | Out-Host } else { Stop-Service -Name $Name -Force -ErrorAction SilentlyContinue }
        }
        Start-Sleep -Seconds 1
        $status = Get-TaskmasterServiceStatus -Name $Name
    }
    if (-not $status) { return }

    if ($hasExe) { & $ExePath uninstall | Out-Host } else { & sc.exe delete $Name | Out-Null }

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (Get-TaskmasterServiceStatus -Name $Name) {
        if ((Get-Date) -ge $deadline) {
            throw "Le service $Name reste marque pour suppression apres $TimeoutSeconds secondes. Fermez la console Services (services.msc) et le Gestionnaire des taches, ou redemarrez le serveur, puis relancez l'installation."
        }
        Start-Sleep -Seconds 1
    }
}

function Add-TaskmasterLogLine {
    <# Appends a line to install.log from the MSI actions, which run without a transcript. Never fails the install. #>
    param(
        [string] $Path,
        [Parameter(Mandatory)] [string] $Message
    )
    Write-Host $Message
    if (-not $Path) { return }
    try {
        New-Item -ItemType Directory -Path (Split-Path $Path) -Force | Out-Null
        Add-Content -Path $Path -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Message" -Encoding UTF8
    } catch {
        Write-Warning "Ecriture impossible dans $Path : $($_.Exception.Message)"
    }
}

function Get-TaskmasterProcess {
    <#
      Processes running a program shipped by Taskmaster, found by executable path:
      an orphaned node.exe survives its service and still locks app\node_modules.
      Only the shipped folders are looked at, whatever the root is.
    #>
    param([Parameter(Mandatory)] [string] $InstallRoot)
    $root = [System.IO.Path]::GetFullPath($InstallRoot).TrimEnd('\')
    $prefixes = @('app', 'runtime', 'garnet', 'service') | ForEach-Object { "$root\$_\" }
    Get-CimInstance Win32_Process | Where-Object {
        $path = $_.ExecutablePath
        $path -and @($prefixes | Where-Object { $path.StartsWith($_, [System.StringComparison]::OrdinalIgnoreCase) }).Count -gt 0
    }
}

function Stop-TaskmasterRuntime {
    <#
      Stops the Taskmaster services, then kills whatever still runs from the
      install folder, and returns only once nothing is left.
    #>
    param(
        [Parameter(Mandatory)] [string] $InstallRoot,
        # Application first: it depends on the cache. Above WinSW's 30 s stoptimeout.
        [string[]] $ServiceNames = @('Taskmaster', 'TaskmasterCache'),
        [int] $TimeoutSeconds = 45,
        [string] $LogPath
    )
    foreach ($name in $ServiceNames) {
        $status = Get-TaskmasterServiceStatus -Name $name
        if (-not $status -or $status -eq 'Stopped') { continue }
        Add-TaskmasterLogLine -Path $LogPath -Message "Arret du service $name..."
        Stop-Service -Name $name -Force -NoWait -ErrorAction SilentlyContinue
        $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
        while ($status -and $status -ne 'Stopped' -and (Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds 500
            $status = Get-TaskmasterServiceStatus -Name $name
        }
        if ($status -and $status -ne 'Stopped') {
            # Killing its process would make Windows restart it: drop the recovery
            # actions first. The service is registered again right afterwards.
            Add-TaskmasterLogLine -Path $LogPath -Message "Le service $name ne repond pas (etat : $status), arret force."
            & sc.exe failure $name reset= 0 actions= '""' | Out-Null
        }
    }

    $deadline = (Get-Date).AddSeconds(30)
    while ($true) {
        $running = @(Get-TaskmasterProcess -InstallRoot $InstallRoot)
        if ($running.Count -eq 0) { return }
        if ((Get-Date) -ge $deadline) {
            $list = ($running | ForEach-Object { "$($_.Name) (PID $($_.ProcessId))" }) -join ', '
            throw "Impossible d'arreter les processus Taskmaster : $list. Redemarrez le serveur puis relancez l'installation."
        }
        foreach ($process in $running) {
            Add-TaskmasterLogLine -Path $LogPath -Message "Arret du processus $($process.Name) (PID $($process.ProcessId))."
            Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Seconds 1
    }
}

function Register-TaskmasterService {
    <# Runs WinSW `install`, retrying while Windows is still releasing the previous registration. #>
    param(
        [Parameter(Mandatory)] [string] $ExePath,
        [int] $Attempts = 5,
        [int] $DelaySeconds = 3
    )
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        & $ExePath install | Out-Host
        if ($LASTEXITCODE -eq 0) { return }
        if ($attempt -lt $Attempts) { Start-Sleep -Seconds $DelaySeconds }
    }
    throw "WinSW 'install' failed with exit code $LASTEXITCODE"
}

function Hide-TaskmasterCommandLineSecrets {
    <#
      Masks the passwords and connection strings passed to orchestrate-install.ps1
      in a line of text. Start-Transcript copies the whole command line into the
      log header and PowerShell 5.1 has no option to leave it out.
    #>
    param([AllowEmptyString()] [string] $Line)
    if ($Line -notmatch 'orchestrate-install\.ps1') { return $Line }
    # A value ends at the next parameter of orchestrate-install.ps1, not at any " -word" a password may contain.
    $parameters = 'Port|AccessMode|HostName|PublicUrl|OfflineMode|BackupPath|DataDir|InstallDir|PostgresMode|PostgresInstallerPath|ExistingDatabaseUrl|ExistingPgBinPath|PostgresDbHost|PostgresDbPort|PostgresDb|PostgresUser|PostgresPassword|PostgresAdminUser|PostgresAdminPassword|RedisMode|MemuraiInstallerPath|ExistingRedisUrl|RedisDbHost|RedisDbPort'
    return $Line -replace "(-(?:PostgresPassword|PostgresAdminPassword|ExistingDatabaseUrl|ExistingRedisUrl) )(?=\S).+?(?=\s-(?:$parameters)(?:\s|`$)|`$)", '$1********'
}

function Protect-TaskmasterLog {
    <# Rewrites the install log with the secrets masked, earlier runs included. #>
    param([Parameter(Mandatory)] [string] $Path)
    if (-not (Test-Path $Path)) { return }
    $lines = @(Get-Content -Path $Path -Encoding UTF8 | ForEach-Object { Hide-TaskmasterCommandLineSecrets $_ })
    Set-Content -Path $Path -Value $lines -Encoding UTF8
}

function New-RandomSecret {
    <# Cryptographically random secret, base64url-encoded (no padding), for AUTH_SECRET / BOOTSTRAP_SECRET / BACKUP_ENCRYPTION_KEY. #>
    param(
        [int] $Bytes = 48
    )
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $buffer = New-Object byte[] $Bytes
        $rng.GetBytes($buffer)
        $b64 = [Convert]::ToBase64String($buffer)
        return $b64.TrimEnd('=').Replace('+', '-').Replace('/', '_')
    } finally {
        $rng.Dispose()
    }
}

function New-RandomPassword {
    <# Cryptographically random alphanumeric password (safe to embed in a DSN without extra escaping). #>
    param(
        [int] $Length = 24
    )
    $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] $Length
        $rng.GetBytes($bytes)
        $chars = for ($i = 0; $i -lt $Length; $i++) { $alphabet[$bytes[$i] % $alphabet.Length] }
        return -join $chars
    } finally {
        $rng.Dispose()
    }
}

function ConvertTo-DsnEncoded {
    <# Percent-encodes a DATABASE_URL user/password component (RFC 3986 userinfo). #>
    param([Parameter(Mandatory)] [string] $Value)
    [System.Uri]::EscapeDataString($Value)
}

# Well-known SIDs (locale-independent) for BUILTIN\Administrators and
# NT AUTHORITY\SYSTEM, used with icacls's `*SID` syntax below. Confirmed on a
# real (French-localized) Windows Server install: constructing a
# FileSystemAccessRule/NTAccount from the ENGLISH name string
# ('BUILTIN\Administrators') round-trips fine on its own, but AddAccessRule
# throws "Some or all identity references could not be translated" - .NET's
# ACL merge internals need to resolve that identity against the OS's actual
# (here: French) display name for that alias, which the English string
# doesn't match. SIDs are language-independent and always resolve correctly
# regardless of the target machine's locale.
$script:BuiltinAdministratorsSid = 'S-1-5-32-544'
$script:NtAuthoritySystemSid = 'S-1-5-18'

function Protect-TaskmasterConfigAcl {
    <#
      Restricts read access on the ProgramData\Taskmaster\config directory (and
      its .env file) to Administrators, SYSTEM, and the Taskmaster service
      account. Never grants Users/Everyone.

      Uses icacls.exe rather than Get-Acl/Set-Acl: those cmdlets need
      Microsoft.PowerShell.Security, and loading that module a second time in
      the same process - which reliably happens under Burn's elevated
      ExePackage - throws a "TypeData member already present" error that
      turned out to be genuinely unsuppressable (tried -ErrorAction,
      $ErrorActionPreference save/restore at multiple call sites, a fresh
      DirectorySecurity object instead of one from Get-Acl - all failed the
      same way across several real install attempts). icacls is a separate
      native exe, entirely unaffected by any of this.
    #>
    param(
        [Parameter(Mandatory)] [string] $Path,
        [string] $ServiceAccount = 'NT AUTHORITY\LocalService'
    )
    & icacls.exe $Path /inheritance:r | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls /inheritance:r a echoue sur $Path (code $LASTEXITCODE)." }
    & icacls.exe $Path /grant:r "*${script:BuiltinAdministratorsSid}:(OI)(CI)F" "*${script:NtAuthoritySystemSid}:(OI)(CI)F" "${ServiceAccount}:(OI)(CI)RX" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls /grant a echoue sur $Path (code $LASTEXITCODE)." }
}

function Grant-TaskmasterDataAcl {
    <# Grants the service account modify rights on a ProgramData\Taskmaster data subfolder. Uses icacls.exe - see Protect-TaskmasterConfigAcl. #>
    param(
        [Parameter(Mandatory)] [string] $Path,
        [string] $ServiceAccount = 'NT AUTHORITY\LocalService'
    )
    & icacls.exe $Path /grant "${ServiceAccount}:(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "icacls /grant a echoue sur $Path (code $LASTEXITCODE)." }
}

function New-EnvFileIfMissing {
    <#
      Writes C:\ProgramData\Taskmaster\config\.env only if it does not already
      exist. Never overwrites an existing file (upgrade/repair safety) and never
      logs the values it writes.
    #>
    param(
        [Parameter(Mandatory)] [string] $Path,
        [Parameter(Mandatory)] [hashtable] $Values
    )
    if (Test-Path $Path) {
        Write-Stage "Configuration existante conservee : $Path"
        return $false
    }
    $dir = Split-Path -Parent $Path
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }

    $lines = foreach ($key in $Values.Keys) { "$key=$($Values[$key])" }
    # No -Verbose/-Debug output here by design: this file contains secrets.
    Set-Content -Path $Path -Value $lines -Encoding UTF8 -NoNewline:$false
    return $true
}

function Wait-ForTcpPortFree {
    <# Blocks until nothing listens on 127.0.0.1:port, or throws after TimeoutSeconds. #>
    param(
        [Parameter(Mandatory)] [int] $Port,
        [int] $TimeoutSeconds = 30
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (Test-TcpPortInUse -Port $Port) {
        if ((Get-Date) -ge $deadline) { throw "Le port $Port reste occupe." }
        Start-Sleep -Seconds 1
    }
}

function Test-TcpPortInUse {
    <# $true when something accepts connections on 127.0.0.1:port. #>
    param([Parameter(Mandatory)] [int] $Port)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        return $client.ConnectAsync('127.0.0.1', $Port).Wait(2000) -and $client.Connected
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Undo-CacheSwitch {
    <#
      Takes a failed run back to the cache it started with. Order matters:
      Windows refuses to stop a service while a dependent one is running, and a
      dependency on a removed service blocks Taskmaster from starting (1075).
    #>
    param(
        [Parameter(Mandatory)] [string] $ServiceDir,
        [string[]] $Dependencies = @(),       # what Taskmaster keeps depending on
        [string] $MemuraiStartType            # set when this run disabled Memurai
    )
    if ((Get-TaskmasterServiceStatus) -and (Get-TaskmasterServiceStatus) -ne 'Stopped') {
        Stop-Service -Name 'Taskmaster' -Force
    }
    Remove-TaskmasterService -ExePath (Join-Path $ServiceDir 'garnet-service.exe') -Name 'TaskmasterCache'
    if (Get-TaskmasterServiceStatus) {
        $depend = if ($Dependencies.Count -gt 0) { $Dependencies -join '/' } else { '/' }
        & sc.exe config Taskmaster depend= $depend | Out-Null
    }
    if ($MemuraiStartType) {
        $startType = if ($MemuraiStartType -like 'Auto*') { 'Automatic' } else { $MemuraiStartType }
        Set-Service -Name 'Memurai' -StartupType $startType
        Start-Service -Name 'Memurai'
    }
}

function Resolve-RedisMode {
    <#
      'Bundled' (the TaskmasterCache service shipped with Taskmaster) or
      'Existing' (a server managed by someone else). In order: what the admin
      asked for, what a previous install recorded, then what is on the machine.
      Only a Memurai, or nothing at all, is replaced on this machine's own
      address without a password.
    #>
    param(
        [string] $Requested = 'Auto',
        [AllowEmptyString()] [AllowNull()] [string] $Saved,
        [Parameter(Mandatory)] [string] $RedisUrl,
        [bool] $HasBundledService = $false,
        [bool] $HasMemurai = $false,
        [bool] $PortInUse = $false
    )
    $isLocal = $RedisUrl -match '^redis://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(/\d*)?$'
    if ($Requested -eq 'Existing') { return 'Existing' }
    if ($Requested -eq 'Bundled') {
        if (-not $isLocal) {
            throw "REDIS_MODE=Bundled, mais REDIS_URL ne designe pas ce serveur sans mot de passe. Mettez REDIS_URL=redis://127.0.0.1:6379 dans le .env, ou utilisez REDIS_MODE=Existing."
        }
        return 'Bundled'
    }
    if ($Saved -eq 'existing') { return 'Existing' }
    if (-not $isLocal) { return 'Existing' }
    if ($Saved -eq 'bundled' -or $HasBundledService -or $HasMemurai) { return 'Bundled' }
    if ($PortInUse) { return 'Existing' }
    return 'Bundled'
}

function Set-EnvFileValue {
    <# Sets one KEY=VALUE line of an existing .env, leaving every other line as it is. #>
    param(
        [Parameter(Mandatory)] [string] $Path,
        [Parameter(Mandatory)] [string] $Key,
        [Parameter(Mandatory)] [string] $Value
    )
    $lines = @(Get-Content -Path $Path -Encoding UTF8 | Where-Object { $_ -notmatch "^$([regex]::Escape($Key))=" })
    Set-Content -Path $Path -Value ($lines + "$Key=$Value") -Encoding UTF8
}

function Read-EnvFile {
    <#
      Parses an existing KEY=VALUE .env file (as written by New-EnvFileIfMissing)
      into a hashtable. Used by orchestrate-install.ps1 to detect an upgrade
      (the .env from a previous install already exists) and reuse its
      DATABASE_URL/REDIS_URL/PORT instead of whatever defaults the MSI
      properties carry when TaskmasterConfigDlg is skipped on upgrade (see
      UI.wxs's WIX_UPGRADE_DETECTED condition). Splits only on the first '='
      so a value containing '=' (e.g. a DSN query string) is not truncated.
      Returns an empty hashtable, never $null, when the file doesn't exist.
    #>
    param(
        [Parameter(Mandatory)] [string] $Path
    )
    $values = @{}
    if (-not (Test-Path $Path)) { return $values }
    foreach ($line in Get-Content -Path $Path -Encoding UTF8) {
        if (-not $line -or $line.TrimStart().StartsWith('#')) { continue }
        $idx = $line.IndexOf('=')
        if ($idx -lt 1) { continue }
        $key = $line.Substring(0, $idx).Trim()
        $value = $line.Substring($idx + 1)
        $values[$key] = $value
    }
    return $values
}

function Wait-ForTcpPort {
    <# Blocks until host:port accepts a TCP connection, or throws after TimeoutSeconds. #>
    param(
        [Parameter(Mandatory)] [string] $ComputerName,
        [Parameter(Mandatory)] [int] $Port,
        [int] $TimeoutSeconds = 60,
        [string] $Label = "$ComputerName`:$Port"
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $delayMs = 500
    while ((Get-Date) -lt $deadline) {
        try {
            $client = New-Object System.Net.Sockets.TcpClient
            $task = $client.ConnectAsync($ComputerName, $Port)
            if ($task.Wait(2000) -and $client.Connected) {
                $client.Close()
                Write-Stage "$Label est joignable."
                return
            }
            $client.Close()
        } catch {
            # ignore and retry
        }
        Start-Sleep -Milliseconds $delayMs
        $delayMs = [Math]::Min($delayMs * 1.5, 5000)
    }
    throw "Timeout: $Label n'est pas joignable apres $TimeoutSeconds secondes."
}

function Test-RedisPingable {
    <# Sends a raw RESP PING and checks for +PONG - works against Redis, Memurai and Garnet alike. #>
    param(
        [Parameter(Mandatory)] [string] $ComputerName,
        [Parameter(Mandatory)] [int] $Port,
        [int] $TimeoutMs = 2000
    )
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        if (-not $client.ConnectAsync($ComputerName, $Port).Wait($TimeoutMs)) { return $false }
        $stream = $client.GetStream()
        $stream.ReadTimeout = $TimeoutMs
        $bytes = [System.Text.Encoding]::ASCII.GetBytes("PING`r`n")
        $stream.Write($bytes, 0, $bytes.Length)
        $buffer = New-Object byte[] 32
        $read = $stream.Read($buffer, 0, $buffer.Length)
        $response = [System.Text.Encoding]::ASCII.GetString($buffer, 0, $read)
        $client.Close()
        return $response.StartsWith('+PONG')
    } catch {
        return $false
    }
}

function Assert-FileHash {
    <# Verifies a downloaded/staged payload's SHA-256 against an expected value before use. #>
    param(
        [Parameter(Mandatory)] [string] $Path,
        [Parameter(Mandatory)] [string] $ExpectedSha256
    )
    if (-not (Test-Path $Path)) {
        throw "Payload introuvable : $Path"
    }
    $actual = (Get-FileHash -Path $Path -Algorithm SHA256).Hash
    if ($actual.ToUpperInvariant() -ne $ExpectedSha256.ToUpperInvariant()) {
        throw "SHA-256 mismatch for $Path`nExpected: $ExpectedSha256`nActual:   $actual"
    }
}

# No Export-ModuleMember here: this file is dot-sourced (`. path\to\this.psm1`)
# everywhere it's used, not Import-Module'd - Export-ModuleMember only works
# inside an actual module-loading context and, called outside one, silently
# prevented EVERY function above from ever reaching the caller's scope
# (confirmed by direct testing: dot-sourcing completed without throwing, yet
# not one of this file's 11 functions was defined afterward). Switching to
# dot-sourcing itself was necessary to route around a separate PowerShell 5.1
# quirk: Import-Module-ing this file was the trigger for "TypeData member
# already present" duplicate-registration errors under Burn's elevated
# ExePackage process (see the Microsoft.PowerShell.Security preload comment
# above) - confirmed across several real install attempts.

function Resolve-TaskmasterPublicUrl {
    <# Resolve browser links without changing existing deployment configuration. #>
    param(
        [string] $PublicUrl,
        [string] $HostName = 'localhost',
        [int] $Port = 3000,
        [switch] $IsUpgrade,
        [string] $ExistingUrl
    )
    $fallback = "http://$($HostName):$Port"
    $uri = $null
    if ($IsUpgrade) {
        # A malformed legacy URL must not prevent an otherwise valid upgrade.
        # Never replace the preserved .env using an installer's default values.
        if ($ExistingUrl -and [Uri]::TryCreate($ExistingUrl, [UriKind]::Absolute, [ref]$uri) -and
            $uri.Scheme -in @('http', 'https') -and $uri.Host -and -not $uri.UserInfo) {
            return $uri.GetLeftPart([UriPartial]::Authority)
        }
        return $fallback
    }
    if (-not $PublicUrl) { return $fallback }
    if ($PublicUrl -match '[\r\n"]' -or
        -not [Uri]::TryCreate($PublicUrl, [UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -notin @('http', 'https') -or -not $uri.Host -or $uri.UserInfo -or
        $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') {
        throw 'URL publique invalide : utilisez une URL HTTP(S), sans chemin, identifiant ni paramètres.'
    }
    return $uri.GetLeftPart([UriPartial]::Authority)
}
