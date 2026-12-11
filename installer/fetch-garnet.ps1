<#
.SYNOPSIS
  Assembles the cache shipped with Taskmaster into one folder: Garnet, its
  settings and licence, and a private copy of the .NET runtime in dotnet\, so
  that nothing is downloaded on the target server. Used by build.ps1 and by
  test-garnet-service.ps1: versions and hashes live here only.
#>
param(
    [Parameter(Mandatory)] [string] $Destination
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common\Taskmaster.Common.ps1')

# Both MIT licensed.
$garnetVersion = '2.2.15'
$garnetSha256 = '4edb21afc42d036b2e7feca27e982377988097428e32d0cdf300c07ca822d42a'
$dotnetVersion = '10.0.16'
$dotnetSha256 = 'd1259eddbd6dcbceee3ec848373bbd22dffc49961807fea1912e2da29ce61e74'

$temp = [System.IO.Path]::GetTempPath()
$garnetZip = Join-Path $temp "garnet-$garnetVersion-win-x64.zip"
Invoke-WebRequest -Uri "https://github.com/microsoft/garnet/releases/download/v$garnetVersion/win-x64-based-readytorun.zip" -OutFile $garnetZip -UseBasicParsing
Assert-FileHash -Path $garnetZip -ExpectedSha256 $garnetSha256
$dotnetZip = Join-Path $temp "dotnet-runtime-$dotnetVersion-win-x64.zip"
Invoke-WebRequest -Uri "https://builds.dotnet.microsoft.com/dotnet/Runtime/$dotnetVersion/dotnet-runtime-$dotnetVersion-win-x64.zip" -OutFile $dotnetZip -UseBasicParsing
Assert-FileHash -Path $dotnetZip -ExpectedSha256 $dotnetSha256

$extract = Join-Path $temp "garnet-$garnetVersion-extract"
Remove-Item $extract, $Destination -Recurse -Force -ErrorAction SilentlyContinue
Expand-Archive -Path $garnetZip -DestinationPath $extract
New-Item -ItemType Directory -Path $Destination -Force | Out-Null
# 'Service' is Garnet's own Windows service host: unused, WinSW runs the server.
Get-ChildItem (Join-Path $extract 'net10.0') | Where-Object { $_.Name -ne 'Service' } |
    Copy-Item -Destination $Destination -Recurse
Copy-Item (Join-Path $PSScriptRoot 'garnet\garnet.conf') $Destination
Copy-Item (Join-Path $PSScriptRoot 'garnet\LICENSE-Garnet.txt') $Destination
Expand-Archive -Path $dotnetZip -DestinationPath (Join-Path $Destination 'dotnet')
Remove-Item $extract -Recurse -Force
