# installer/payloads/

> [!NOTE]
> `build.ps1` builds the MSI only. This folder is only used by the former `Setup.exe` path (`Bundle.wxs`), kept for reference.

This directory holds **binary payloads only**: never commit installer binaries
to git (`.gitignore` excludes `*.exe`/`*.msi` here, keeping only this README
and `checksums.sha256`).

## What the build fetches

| Payload | How it's obtained | Why it can be shipped |
|---|---|---|
| Node.js 24 LTS x64 runtime | `build.ps1`, from nodejs.org, verified against `SHASUMS256.txt` | Freely redistributable |
| WinSW (service wrapper) | `build.ps1`, from GitHub Releases, SHA-256 pinned in `build.ps1` | Apache-2.0 |
| Garnet (cache) | `fetch-garnet.ps1`, from GitHub Releases, SHA-256 pinned there | MIT |
| .NET runtime used by Garnet | `fetch-garnet.ps1`, from builds.dotnet.microsoft.com, SHA-256 pinned there | MIT |
| PostgreSQL 18 x64 installer (`Setup.exe` only) | From EnterpriseDB, verified against `checksums.sha256` | PostgreSQL License |

All but the last one end up inside the MSI, so the target server needs no
internet access.

## Updating Garnet or .NET

Change the version and the SHA-256 in `installer/fetch-garnet.ps1`
(`Get-FileHash -Algorithm SHA256`). The `windows-backups` CI job then installs
the real service and runs the compatibility tests against it.
