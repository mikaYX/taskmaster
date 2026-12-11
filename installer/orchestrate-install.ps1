#Requires -RunAsAdministrator
<#
.SYNOPSIS
  End-to-end orchestration invoked by the Setup.exe (WiX Burn) bootstrapper
  after the PostgreSQL/Memurai/Taskmaster-MSI chain has run: generates
  secrets, provisions PostgreSQL and the cache (or wires up existing external
  servers), writes C:\ProgramData\Taskmaster\config\.env, runs Prisma
  migrations, installs the Windows Service, and verifies the installation.
  Prints only French-language progress lines and a final result - no secret
  ever appears in output or logs.

.NOTES
  Cannot be executed/verified in this environment - requires a real Windows
  Server 2019 x64 host. See docs/windows-server-2019-local.md.
#>
param(
    [int] $Port = 3000,
    [ValidateSet('Local', 'Lan')] [string] $AccessMode = 'Local',
    [string] $HostName = 'localhost',
    # Public HTTPS origin when the service is behind a reverse proxy.
    [string] $PublicUrl,
    # Update checks call out to GitHub, so they are off by default (offline). The
    # standalone MSI always passes this: '1'/'true' = offline, empty = checks enabled.
    [string] $OfflineMode = 'true',
    # Folder for the backup archives (BACKUP_STORAGE_PATH). Empty keeps
    # <DataDir>\backups. Must be absolute: a drive path or a UNC share.
    [string] $BackupPath,
    [string] $DataDir = 'C:\ProgramData\Taskmaster',
    [string] $InstallDir = 'C:\Program Files\Taskmaster\app',

    [ValidateSet('Local', 'Existing')] [string] $PostgresMode = 'Local',
    [string] $PostgresInstallerPath,
    [string] $ExistingDatabaseUrl,
    [string] $ExistingPgBinPath, # required when -PostgresMode Existing, for backup/restore (pg_dump.exe/pg_restore.exe)
    # Discrete alternative to -ExistingDatabaseUrl, used by Taskmaster.msi's
    # own native UI dialogs (which collect host/port/db/user/password as
    # separate fields, not one DSN string). When -PostgresPassword is
    # supplied, it takes precedence and -ExistingDatabaseUrl is built from
    # these below, DSN-encoding the user/password properly - raw string
    # concatenation into a URL breaks if either contains '@', ':', '/', '%'.
    [string] $PostgresDbHost = 'localhost',
    [int] $PostgresDbPort = 5432,
    [string] $PostgresDb = 'taskmaster',
    [string] $PostgresUser = 'taskmaster',
    [string] $PostgresPassword,
    # Optional superuser credentials (e.g. the "postgres" role), used ONLY to
    # idempotently create/update the app's own role+database below - never
    # stored, never used again afterwards. Left blank means "the DBA already
    # created the taskmaster role/database themselves" (previous behaviour,
    # unchanged). Without this, "Existing" mode had no way to provision
    # anything - it just tried to log in AS the app role directly, which
    # fails with Prisma P1000 the first time that role doesn't exist yet.
    [string] $PostgresAdminUser = 'postgres',
    [string] $PostgresAdminPassword,

    # Auto: the cache shipped with Taskmaster (Bundled), unless the configuration
    # points to a server someone else manages (Existing). See Resolve-RedisMode.
    [ValidateSet('Auto', 'Bundled', 'Existing')] [string] $RedisMode = 'Auto',
    [string] $ExistingRedisUrl,
    [string] $RedisDbHost = 'localhost',
    [int] $RedisDbPort = 6379
)

# The service answers in HTTPS when TLS_CERT_FILE is set (usually a self-signed
# certificate), so the local probe tries HTTP first and then HTTPS ignoring the certificate.
function Invoke-LocalProbe {
    param([string]$Path, [int]$Port, [int]$TimeoutSec = 5)
    try {
        return Invoke-WebRequest -Uri "http://127.0.0.1:$Port$Path" -UseBasicParsing -TimeoutSec $TimeoutSec
    } catch {
        $previous = [System.Net.ServicePointManager]::ServerCertificateValidationCallback
        try {
            [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
            if (-not ("TaskmasterTrustAll" -as [type])) {
                Add-Type -TypeDefinition "public class TaskmasterTrustAll { public static bool Accept(object s, System.Security.Cryptography.X509Certificates.X509Certificate c, System.Security.Cryptography.X509Certificates.X509Chain h, System.Net.Security.SslPolicyErrors e) { return true; } }"
            }
            [System.Net.ServicePointManager]::ServerCertificateValidationCallback = [System.Net.Security.RemoteCertificateValidationCallback][TaskmasterTrustAll].GetMethod("Accept").CreateDelegate([System.Net.Security.RemoteCertificateValidationCallback])
            return Invoke-WebRequest -Uri "https://127.0.0.1:$Port$Path" -UseBasicParsing -TimeoutSec $TimeoutSec
        } finally {
            [System.Net.ServicePointManager]::ServerCertificateValidationCallback = $previous
        }
    }
}


$ErrorActionPreference = 'Stop'

# Logging starts BEFORE anything else (including the common module import)
# can throw. Previously Start-Transcript ran only after Import-Module +
# Assert-WindowsX64 succeeded, so a failure in either of those was completely
# silent - no log line, no transcript, nothing - which is exactly what made a
# real install failure (Burn's elevated child process hitting an error here)
# next to impossible to diagnose from the install.log alone.
$envFilePath = Join-Path $DataDir 'config\.env'
$logPath = Join-Path $DataDir 'logs\install.log'
New-Item -ItemType Directory -Path (Split-Path $logPath) -Force | Out-Null
Start-Transcript -Path $logPath -Append | Out-Null

# Referenced by the catch block's cleanup below - must exist even if the
# script fails before the line that normally sets it, otherwise Set-
# StrictMode (in effect via the dot-sourced common script) throws
# "Impossible d'extraire la variable" INSIDE the cleanup itself, hiding the
# real failure. Confirmed on a real install that failed before reaching
# New-EnvFileIfMissing.
$wasCreated = $false
$isUpgrade = Test-Path $envFilePath
$serviceStepStarted = $false
$serviceDependencies = @()
$cacheStepStarted = $false
$memuraiStartType = $null # set when this run disables Memurai

try {
    # Dot-sourced, not Import-Module'd: see Taskmaster.Common.ps1's own header
    # comment for why - Import-Module-ing that file was the trigger for
    # PowerShell 5.1's "TypeData member already present" duplicate-
    # registration errors under Burn's elevated ExePackage process, and (once
    # those were worked around) Export-ModuleMember silently prevented every
    # function in it from ever reaching this scope in the first place, since
    # dot-sourcing a .psm1 (as opposed to a .ps1) still carries an implicit
    # module boundary. Confirmed across several real install attempts.
    . (Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1')
    Assert-WindowsX64

    # ---- Upgrade detection: reuse the existing .env instead of re-asking --
    # $envFilePath's location (ProgramData, not the chosen install dir) is
    # fixed regardless of TASKMASTERROOT, so its mere presence is a reliable,
    # self-contained signal that Taskmaster is already installed - this
    # doesn't depend on the MSI's own WIX_UPGRADE_DETECTED property (used by
    # UI.wxs to skip TaskmasterConfigDlg) being plumbed through here at all.
    # This matters because RunOrchestrateInstall (Product.wxs) still runs on
    # every upgrade, and without this override it would rebuild
    # DATABASE_URL/REDIS_URL/PORT from the MSI properties' hardcoded defaults
    # (localhost/5432/taskmaster/3000...) - exactly the values
    # TaskmasterConfigDlg is now skipped and never collects on upgrade - and
    # run `prisma migrate deploy` against the wrong target instead of the
    # real production database this instance has actually been using.
    $existingEnv = @{}
    if ($isUpgrade) {
        Write-Stage 'Installation existante detectee : reutilisation de la configuration (.env) existante...'
        $existingEnv = Read-EnvFile -Path $envFilePath
    }

    if ($isUpgrade -and $existingEnv['DATABASE_URL']) {
        $ExistingDatabaseUrl = $existingEnv['DATABASE_URL']
        $PostgresMode = 'Existing'
    } elseif ($PostgresMode -eq 'Existing' -and $PostgresPassword) {
        $encodedUser = ConvertTo-DsnEncoded $PostgresUser
        $encodedPassword = ConvertTo-DsnEncoded $PostgresPassword
        $ExistingDatabaseUrl = "postgresql://$encodedUser`:$encodedPassword@${PostgresDbHost}:$PostgresDbPort/$PostgresDb"
    }
    if ($isUpgrade -and $existingEnv['REDIS_URL']) {
        $ExistingRedisUrl = $existingEnv['REDIS_URL']
    } elseif (-not $ExistingRedisUrl) {
        $ExistingRedisUrl = "redis://${RedisDbHost}:$RedisDbPort"
    }
    $cachePort = if ($ExistingRedisUrl -match ':(\d+)(/\d*)?$') { [int] $Matches[1] } else { 6379 }
    $memurai = Get-Service -Name 'Memurai' -ErrorAction SilentlyContinue
    $RedisMode = Resolve-RedisMode -Requested $RedisMode -Saved $existingEnv['TASKMASTER_REDIS_MODE'] `
        -RedisUrl $ExistingRedisUrl -HasBundledService ([bool](Get-TaskmasterServiceStatus -Name 'TaskmasterCache')) `
        -HasMemurai ($null -ne $memurai) -PortInUse (Test-TcpPortInUse -Port $cachePort)
    if ($isUpgrade -and $existingEnv['PORT']) {
        $Port = [int] $existingEnv['PORT']
    }

    $backendUrl = Resolve-TaskmasterPublicUrl -PublicUrl $PublicUrl -HostName $HostName -Port $Port `
        -IsUpgrade:$isUpgrade -ExistingUrl $existingEnv['FRONTEND_URL']

    # ---- Existing PostgreSQL: create/update the app's own role+database --
    # Runs BEFORE the prerequisite auth check below, which logs in AS the
    # app role - that would always fail on a brand-new role otherwise.
    # Skipped entirely (previous behaviour) when no admin password was
    # supplied - the DBA is assumed to have already created everything -
    # and unconditionally skipped on upgrade: the role/database were already
    # created by the original install, and re-running this against
    # freshly-defaulted admin credentials (blank, since TaskmasterConfigDlg
    # is skipped on upgrade) would do nothing useful anyway.
    if (-not $isUpgrade -and $PostgresMode -eq 'Existing' -and $PostgresAdminPassword) {
        Write-Stage 'Creation/mise a jour du role et de la base PostgreSQL (acces admin)...'
        $encodedAdminUser = ConvertTo-DsnEncoded $PostgresAdminUser
        $encodedAdminPassword = ConvertTo-DsnEncoded $PostgresAdminPassword
        # Connects to the "postgres" maintenance database, never to
        # $PostgresDb directly - the whole point is that $PostgresDb might
        # not exist yet.
        $adminDatabaseUrl = "postgresql://$encodedAdminUser`:$encodedAdminPassword@${PostgresDbHost}:$PostgresDbPort/postgres"

        $nodeExeForProvision = Join-Path $InstallDir '..\runtime\node\node.exe'
        $provisionScript = Join-Path $PSScriptRoot 'provision\provision-existing-postgres.js'
        $env:TASKMASTER_ADMIN_DATABASE_URL = $adminDatabaseUrl
        $env:TASKMASTER_APP_DB_USER = $PostgresUser
        $env:TASKMASTER_APP_DB_NAME = $PostgresDb
        $env:TASKMASTER_APP_DB_PASSWORD = $PostgresPassword
        # provision-existing-postgres.js lives under PROVISIONFOLDER, a
        # SIBLING of APPFOLDER (where node_modules\pg actually is) - Node's
        # module resolution only walks up through ANCESTOR directories, never
        # siblings, so a bare `require('pg')` fails with "Cannot find module
        # 'pg'" without this. Confirmed on a real install.
        $env:NODE_PATH = Join-Path $InstallDir 'node_modules'
        try {
            & $nodeExeForProvision $provisionScript
            if ($LASTEXITCODE -ne 0) { throw "Echec de la creation du role/de la base PostgreSQL via l'acces admin ($PostgresAdminUser). Verifiez le mot de passe admin." }
        } finally {
            Remove-Item Env:\TASKMASTER_ADMIN_DATABASE_URL -ErrorAction SilentlyContinue
            Remove-Item Env:\TASKMASTER_APP_DB_USER -ErrorAction SilentlyContinue
            Remove-Item Env:\TASKMASTER_APP_DB_NAME -ErrorAction SilentlyContinue
            Remove-Item Env:\TASKMASTER_APP_DB_PASSWORD -ErrorAction SilentlyContinue
            Remove-Item Env:\NODE_PATH -ErrorAction SilentlyContinue
        }
        Write-Stage 'Role et base PostgreSQL prets.'
    }

    # The MSI passes the folder as "<path>\." (see PgBinArg in Product.wxs).
    if ($ExistingPgBinPath) {
        $ExistingPgBinPath = ($ExistingPgBinPath -replace '\\\.$', '').TrimEnd('\')
    }

    # Same "<path>\." transport as the PostgreSQL folder (see BackupArg in Product.wxs).
    if ($BackupPath) {
        $BackupPath = ($BackupPath -replace '\\\.$', '').TrimEnd('\')
        if ($BackupPath -match '^[A-Za-z]:$') { $BackupPath += '\' }  # a drive root keeps its backslash
        if ($BackupPath -notmatch '^([A-Za-z]:\\|\\\\[^\\]+\\[^\\]+)') {
            throw "Dossier de sauvegarde invalide ($BackupPath) : indiquez un chemin absolu (D:\Sauvegardes) ou un partage UNC (\\serveur\partage\dossier)."
        }
        try {
            New-Item -ItemType Directory -Force -Path $BackupPath -ErrorAction Stop | Out-Null
        } catch {
            throw "Impossible de creer ou d'acceder au dossier de sauvegarde $BackupPath : $($_.Exception.Message)"
        }
    }

    # ---- Prerequisites (fail fast, before any provisioning/migration) -----
    & (Join-Path $PSScriptRoot 'provision\test-prerequisites.ps1') `
        -Port $Port -InstallDir $InstallDir `
        -PostgresMode $PostgresMode -PostgresInstallerPath $PostgresInstallerPath `
        -ExistingDatabaseUrl $ExistingDatabaseUrl -ExistingPgBinPath $ExistingPgBinPath `
        -RedisMode $RedisMode -ExistingRedisUrl $ExistingRedisUrl

    # ---- PostgreSQL -------------------------------------------------------
    if ($PostgresMode -eq 'Local') {
        $pg = & (Join-Path $PSScriptRoot 'provision\provision-postgres.ps1') -InstallerExePath $PostgresInstallerPath
        $databaseUrl = $pg.DatabaseUrl
        $pgBinPath = $pg.PgBinPath
    } else {
        Write-Stage 'Utilisation du serveur PostgreSQL existant.'
        $databaseUrl = $ExistingDatabaseUrl
        $pgBinPath = $ExistingPgBinPath
        if (-not $pgBinPath) {
            # No folder given: record the newest local PostgreSQL client tools, if any.
            # Otherwise stay blank; the backend repeats this lookup at run time.
            $detected = Get-ChildItem (Join-Path $env:ProgramFiles 'PostgreSQL') -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -match '^\d+(\.\d+)?$' -and (Test-Path (Join-Path $_.FullName 'bin\pg_dump.exe')) } |
                Sort-Object { [double]$_.Name } -Descending | Select-Object -First 1
            if ($detected) { $pgBinPath = Join-Path $detected.FullName 'bin' }
        }
    }

    # ---- Cache (bundled Garnet, or an existing Redis server) ---------------
    $installRoot = Split-Path $InstallDir -Parent
    if ($RedisMode -eq 'Bundled') {
        $cacheStepStarted = $true
        if ($memurai -and "$($memurai.StartType)" -ne 'Disabled') {
            # Kept installed, only disabled: it can be turned back on by hand.
            Write-Stage 'Arret et desactivation de Memurai, remplace par le cache Taskmaster...'
            $memuraiStartType = "$($memurai.StartType)"
            Stop-Service -Name 'Memurai' -Force
            Set-Service -Name 'Memurai' -StartupType Disabled
        }
        & (Join-Path $PSScriptRoot 'provision\install-garnet.ps1') -ServiceDir (Join-Path $installRoot 'service') `
            -GarnetDir (Join-Path $installRoot 'garnet') -DataDir $DataDir -Port $cachePort
        $redisUrl = $ExistingRedisUrl
        if (-not $isUpgrade) { $redisUrl = "redis://127.0.0.1:$cachePort" }
    } else {
        $redisUrl = (& (Join-Path $PSScriptRoot 'provision\provision-cache.ps1') -ExistingRedisUrl $ExistingRedisUrl).RedisUrl
    }

    # ---- Firewall (LAN access only) ---------------------------------------
    if ($AccessMode -eq 'Lan') {
        & (Join-Path $PSScriptRoot 'provision\configure-firewall.ps1') -Port $Port
    }

    # ---- Secrets + .env (only written if it doesn't already exist) --------
    $envValues = [ordered]@{
        NODE_ENV                 = 'production'
        PORT                     = $Port
        BACKEND_URL              = $backendUrl
        FRONTEND_URL             = $backendUrl
        CORS_ORIGIN              = $backendUrl
        TRUST_PROXY              = 'loopback'
        DATABASE_URL             = $databaseUrl
        REDIS_URL                = $redisUrl
        TASKMASTER_REDIS_MODE    = $RedisMode.ToLowerInvariant()
        AUTH_SECRET              = (New-RandomSecret -Bytes 48)
        BOOTSTRAP_SECRET         = (New-RandomSecret -Bytes 24)
        BACKUP_ENCRYPTION_KEY    = (New-RandomSecret -Bytes 48)
        BACKUP_STORAGE_PATH      = $(if ($BackupPath) { $BackupPath } else { Join-Path $DataDir 'backups' })
        PG_BIN_PATH              = $pgBinPath
        TASKMASTER_INSTALL_DIR   = $InstallDir
        TASKMASTER_DATA_DIR      = $DataDir
        TASKMASTER_ENV_FILE      = $envFilePath
        OFFLINE_MODE             = $(if ($OfflineMode -in @('true', '1', 'yes')) { 'true' } else { 'false' })
    }

    $wasCreated = New-EnvFileIfMissing -Path $envFilePath -Values $envValues
    if ($wasCreated) {
        Protect-TaskmasterConfigAcl -Path (Split-Path $envFilePath)
    }

    # ---- Prisma migrations --------------------------------------------------
    Write-Stage 'Migration Prisma...'
    $nodeExe = Join-Path $InstallDir '..\runtime\node\node.exe'
    # NOT node_modules\.bin\prisma.cmd: that's a cmd.exe batch wrapper (starts
    # with `@ECHO off`) meant to be run BY THE SHELL, which itself re-invokes
    # node with the real entry point below - passing it directly to node.exe
    # makes node try to parse batch syntax as JavaScript and fail immediately
    # with a SyntaxError. Confirmed on a real install. Calling the actual JS
    # entry point (which prisma.cmd itself calls via `%dp0%\..\prisma\build\
    # index.js`) directly avoids the wrapper - and keeps control over exactly
    # which node.exe runs it (the bundled portable runtime), which relying on
    # the wrapper's own PATH-based node resolution would not guarantee.
    $prismaCli = Join-Path $InstallDir 'node_modules\prisma\build\index.js'
    Push-Location $InstallDir
    try {
        $env:TASKMASTER_ENV_FILE = $envFilePath
        # prisma.config.cjs (shipped alongside app/, see build.ps1) reads
        # DATABASE_URL straight from process.env - it doesn't dotenv-load any
        # file itself. Without this, `migrate deploy` fails with "the
        # datasource.url property is required in your Prisma config file",
        # confirmed on a real install.
        $env:DATABASE_URL = $databaseUrl
        # Target servers are frequently offline (no internet egress) - stop
        # Prisma's CLI from ever trying to phone home for its telemetry/
        # update-check ping during install.
        $env:CHECKPOINT_DISABLE = '1'
        & $nodeExe $prismaCli migrate deploy --schema=./prisma/schema.prisma
        if ($LASTEXITCODE -ne 0) { throw 'prisma migrate deploy a echoue.' }
    } finally {
        Pop-Location
        Remove-Item Env:\TASKMASTER_ENV_FILE -ErrorAction SilentlyContinue
        Remove-Item Env:\DATABASE_URL -ErrorAction SilentlyContinue
        Remove-Item Env:\CHECKPOINT_DISABLE -ErrorAction SilentlyContinue
    }

    # ---- Windows Service ------------------------------------------------------
    # -ServiceDir is required here too (see the identical fix on the MSI's own
    # InstallServiceCmd in Product.wxs): install-service.ps1's default
    # ('C:\Program Files\Taskmaster\service') is only correct for the default
    # install location. This is a SEPARATE call from the MSI's own
    # InstallService action (which runs earlier, before .env/Prisma are
    # ready) - re-installs/restarts the service now that everything is
    # actually configured. Missing this argument here specifically was
    # confirmed on a real custom-install-directory (C:\TaskmasterCustom) run:
    # every earlier stage (role/database creation, prerequisites, Prisma
    # migration) succeeded, only this un-parameterized call failed with
    # "WinSW service files not found in C:\Program Files\Taskmaster\service".
    $serviceDir = Join-Path (Split-Path $InstallDir -Parent) 'service'
    if ($PostgresMode -eq 'Local') { $serviceDependencies += 'postgresql-x64-18' }
    if ($RedisMode -eq 'Bundled') { $serviceDependencies += 'TaskmasterCache' }
    $serviceStepStarted = $true
    & (Join-Path $PSScriptRoot 'service\install-service.ps1') -ServiceDir $serviceDir -Dependencies $serviceDependencies

    # ---- Start Menu shortcut: write it here, not via MSI's CreateShortcuts -
    # Product.wxs's ShortcutGroup deliberately authors NO <Shortcut> element
    # (only CreateFolder/RemoveFolder for the empty "Taskmaster" folder) -
    # WiX's own CreateShortcuts standard action was confirmed on a real
    # install (fresh AND upgrade) to stall for ~60 seconds and then silently
    # move on WITHOUT ever writing Taskmaster.lnk, whenever the shortcut's
    # Target is a bare http:// URL rather than a local file path - almost
    # certainly the underlying IShellLink/IPersistFile COM machinery
    # stalling on URL moniker resolution under the SYSTEM account Windows
    # Installer's deferred actions run as (no default browser/profile
    # there). A .url (Internet Shortcut) file is a plain
    # [InternetShortcut]-format INI text file - Explorer renders and
    # launches it exactly like a .lnk, but Set-Content needs no COM/shell
    # APIs at all, so it can't hit the same stall. Writing it here (rather
    # than as an MSI File) also means it always carries the REAL resolved
    # $Port (the upgrade-detection override above), not whatever
    # TASKMASTER_PORT happened to hold had a standard MSI action rendered
    # it instead. Cosmetic only (the app itself already listens on the
    # correct $Port regardless), so a failure here is logged but never
    # fails the install.
    try {
        $shortcutDir = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'Taskmaster'
        New-Item -ItemType Directory -Path $shortcutDir -Force | Out-Null
        $shortcutPath = Join-Path $shortcutDir 'Taskmaster.url'
        Set-Content -Path $shortcutPath -Value @('[InternetShortcut]', "URL=$backendUrl/") -Encoding ASCII
    } catch {
        Write-Host "AVERTISSEMENT : impossible de creer/mettre a jour le raccourci du menu Demarrer ($($_.Exception.Message))." -ForegroundColor Yellow
    }

    # ---- Health check ----------------------------------------------------
    Write-Stage 'Controle de sante...'
    Start-Sleep -Seconds 3

    # Get-Service returns $null (not a terminating error) when the service
    # doesn't exist - genuinely expected here for postgresql-x64-18/Memurai
    # in "Existing" mode, since that server may not even be a local Windows
    # service. Under Set-StrictMode -Version Latest (in effect via the
    # dot-sourced common script), `$null.Status` is a terminating error
    # ("the property 'Status' cannot be found"), not simply $null - confirmed
    # on a real install where this crashed the health check outright instead
    # of reporting a clean pass/fail. Capture the service object first so the
    # null case short-circuits before `.Status` is ever touched.
    function Test-ServiceRunning {
        param([string] $Name)
        $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
        return ($null -ne $svc) -and ($svc.Status -eq 'Running')
    }

    $checks = @()
    $checks += @{ Name = 'Service PostgreSQL'; Ok = (Test-ServiceRunning 'postgresql-x64-18') -or ($PostgresMode -eq 'Existing') }
    $checks += @{ Name = 'Service TaskmasterCache'; Ok = (Test-ServiceRunning 'TaskmasterCache') -or ($RedisMode -eq 'Existing') }
    $checks += @{ Name = 'Service Taskmaster'; Ok = (Test-ServiceRunning 'Taskmaster') }

    # 40 retries * ~3s = up to ~120s: generous on purpose. Confirmed on a real
    # install that the freshly-extracted node.exe/cmd.exe (written to disk by
    # ExtractAppArchive/ExtractNodeRuntimeArchive moments earlier) can take
    # 40-50+ seconds to actually start responding the FIRST time they're
    # executed, even though the identical binaries start in under 25s once
    # antivirus real-time protection has already scanned/cached them from an
    # earlier run - the original 15*2s (~30s) budget was tuned against
    # already-cached binaries and undercounted this one-time cold-scan cost
    # on a fresh install.
    $healthOk = $false
    $rootOk = $false
    for ($i = 0; $i -lt 40 -and (-not $healthOk); $i++) {
        try {
            $resp = Invoke-LocalProbe -Path '/api/health' -Port $Port
            $healthOk = $resp.StatusCode -eq 200
        } catch { Start-Sleep -Seconds 3 }
    }
    try {
        $resp = Invoke-LocalProbe -Path '/' -Port $Port
        $rootOk = $resp.StatusCode -eq 200
    } catch { $rootOk = $false }

    $checks += @{ Name = 'GET /api/health'; Ok = $healthOk }
    $checks += @{ Name = 'GET /'; Ok = $rootOk }
    $checks += @{ Name = 'Frontend present (client/index.html)'; Ok = (Test-Path (Join-Path $InstallDir 'client\index.html')) }

    $failed = $checks | Where-Object { -not $_.Ok }
    if ($failed) {
        $names = ($failed | ForEach-Object { $_.Name }) -join ', '
        throw "L'installation a echoue aux controles suivants : $names. Consultez le journal : $logPath"
    }

    # Recorded only once everything works, so that a failed upgrade decides again.
    Set-EnvFileValue -Path $envFilePath -Key 'TASKMASTER_REDIS_MODE' -Value $RedisMode.ToLowerInvariant()

    Write-Host ''
    Write-Host "Taskmaster est installe et accessible sur $backendUrl" -ForegroundColor Green
    Write-Host "Journal d'installation : $logPath"
} catch {
    Write-Host ''
    Write-Host "ECHEC DE L'INSTALLATION : $($_.Exception.Message)" -ForegroundColor Red

    # Best-effort cleanup so a retry starts from a clean slate instead of
    # tripping over half-finished state from this failed attempt. Deliberately
    # narrow in scope - never touches PostgreSQL or an existing Redis server (pre-existing
    # "Existing" servers, or a separate system component in "Local" mode) or
    # ProgramData\Taskmaster's data/backups/logs, only what THIS run itself
    # just created: a brand-new .env (never one that already existed - see
    # $wasCreated from New-EnvFileIfMissing) and, on a fresh install only, the
    # Taskmaster service. On an upgrade the service existed before this run:
    # removing it would leave a working server without any service.
    try {
        if ($wasCreated -and (Test-Path $envFilePath)) {
            Remove-Item $envFilePath -Force -ErrorAction SilentlyContinue
        }
        $serviceDir = Join-Path (Split-Path $InstallDir -Parent) 'service'
        # Undo the cache switch: Memurai comes back as it was. An upgrade that
        # was already using the bundled cache keeps it.
        $undoCache = $cacheStepStarted -and (-not $isUpgrade -or $memuraiStartType)
        if (-not $isUpgrade) {
            & (Join-Path $PSScriptRoot 'service\uninstall-service.ps1') -ServiceDir $serviceDir
        }
        if ($undoCache) {
            $serviceDependencies = @($serviceDependencies | Where-Object { $_ -ne 'TaskmasterCache' })
            Undo-CacheSwitch -ServiceDir $serviceDir -Dependencies $serviceDependencies -MemuraiStartType $memuraiStartType
        }
        if ($isUpgrade) {
            # The server was working before this run: leave it running.
            if (($serviceStepStarted -or $cacheStepStarted) -and -not (Get-TaskmasterServiceStatus)) {
                & (Join-Path $PSScriptRoot 'service\install-service.ps1') -ServiceDir $serviceDir -Dependencies $serviceDependencies
            } elseif ($cacheStepStarted -and (Get-TaskmasterServiceStatus) -eq 'Stopped') {
                Start-Service -Name 'Taskmaster'
            }
        }
    } catch {
        Write-Host "Nettoyage partiel echoue : $($_.Exception.Message)" -ForegroundColor Yellow
    }

    Write-Host "Journal d'installation (aucun secret n'y est ecrit) : $logPath"
    Stop-Transcript | Out-Null
    if (Get-Command Protect-TaskmasterLog -ErrorAction SilentlyContinue) {
        try { Protect-TaskmasterLog -Path $logPath } catch { Write-Warning "Masquage des secrets du journal impossible : $logPath" }
    }
    # PowerShell runs hidden during install (no console to read this from) -
    # open the transcript directly so the failure is visible without the
    # admin having to go hunt for the file themselves.
    Start-Process notepad.exe -ArgumentList $logPath -ErrorAction SilentlyContinue
    exit 1
}

Stop-Transcript | Out-Null
try { Protect-TaskmasterLog -Path $logPath } catch { Write-Warning "Masquage des secrets du journal impossible : $logPath" }
