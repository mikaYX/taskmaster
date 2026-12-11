#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Expands a staged zip (app.zip, runtime/node-runtime.zip or garnet.zip) into its target
  install directory. Invoked by a deferred MSI custom action - the Taskmaster
  app/ and embedded Node runtime are shipped as single zips rather than one
  MSI Component per file, since a full node_modules tree (70k+ files) exceeds
  the MSI 65536-Component hard limit.

.NOTES
  Cannot be executed/verified in this environment - requires a real Windows
  Server 2019 x64 host. See docs/windows-server-2019-local.md.
#>
param(
    [Parameter(Mandatory)] [string] $ArchivePath,
    [Parameter(Mandatory)] [string] $DestinationDir,
    # Root of the installation: every process running from it is stopped first.
    [Parameter(Mandatory)] [string] $InstallRoot,
    [string] $LogPath
)

$ErrorActionPreference = 'Stop'

# MSI directory properties (APPFOLDER/NODEFOLDER) always end in "\". Passing
# a string ending in "\" as an argument to a NATIVE executable (tar.exe
# below) hits the classic CommandLineToArgvW ambiguity: PowerShell's own
# argument-to-command-line quoting doesn't double that trailing backslash,
# so the child process sees an escaped closing quote instead of a path
# separator (tar.exe ends up trying to chdir into 'app"' - a literal quote
# stuck on the end - and fails immediately). Stripping the trailing
# separator here sidesteps the whole class of bug.
$DestinationDir = $DestinationDir.TrimEnd('\', '/')

# Installed under common\ next to the shared helpers; in the repository they are
# in the common\ sub-folder of this script's own folder.
$common = Join-Path $PSScriptRoot 'Taskmaster.Common.ps1'
if (-not (Test-Path $common)) { $common = Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1' }
. $common

# This runs as a quiet MSI action: without this, a failure leaves no readable trace.
trap {
    Add-TaskmasterLogLine -Path $LogPath -Message "ECHEC DE L'EXTRACTION : $($_.Exception.Message)"
    exit 1
}

if (-not (Test-Path $ArchivePath)) {
    throw "Archive introuvable : $ArchivePath"
}

Add-TaskmasterLogLine -Path $LogPath -Message "Extraction de $(Split-Path $ArchivePath -Leaf)..."

# Whatever the MSI's own UninstallService action did or not: a previous failed
# attempt can leave a service or an orphaned node.exe holding files, which then
# fails the purge below with "file in use" (MSI error 1722).
Stop-TaskmasterRuntime -InstallRoot $InstallRoot -LogPath $LogPath

# The zip is the only MSI-tracked file in $DestinationDir - everything else
# extracted from it is invisible to MSI's file tracking. Purge any prior
# extracted content first, so files removed between versions (upgrade) don't
# linger as orphans. Compared by filename (not resolved full path): comparing
# full paths here previously deleted the archive itself before extraction on
# some machines (Resolve-Path vs Get-ChildItem's FullName can normalize a
# short/8.3 path segment like TEMP differently, so the string comparison
# never matched).
$archiveName = Split-Path $ArchivePath -Leaf
# Retried: an antivirus can hold a file for a few seconds after its process ended.
for ($attempt = 1; ; $attempt++) {
    try {
        Get-ChildItem -LiteralPath $DestinationDir -Force |
            Where-Object { $_.Name -ne $archiveName } |
            Remove-Item -Recurse -Force
        break
    } catch {
        if ($attempt -ge 5) {
            throw "Impossible de vider $DestinationDir, un fichier est utilise par un autre programme : $($_.TargetObject) ($($_.Exception.Message))"
        }
        Start-Sleep -Seconds 3
        Stop-TaskmasterRuntime -InstallRoot $InstallRoot -LogPath $LogPath
    }
}

# tar.exe (bundled since Windows 10 1803 / Server 2019) rather than
# Expand-Archive - the latter takes 10+ minutes on a node_modules-sized
# archive (tens of thousands of small files); tar is a couple of seconds.
& tar.exe -x -f $ArchivePath -C $DestinationDir
if ($LASTEXITCODE -ne 0) { throw "tar extraction failed for $ArchivePath (exit $LASTEXITCODE)" }
Remove-Item -LiteralPath $ArchivePath -Force

Add-TaskmasterLogLine -Path $LogPath -Message "Extraction terminee : $DestinationDir"
