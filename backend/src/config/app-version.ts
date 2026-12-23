import { readFileSync } from 'fs';
import { join } from 'path';
import * as semver from 'semver';
import { getAppPackageJsonPath } from './app-paths';

/** Version of the running application, `unknown` when no package.json gives it. */
export function resolveAppVersion(): string {
  const candidates = [
    getAppPackageJsonPath(),
    join(process.cwd(), 'package.json'),
    join(__dirname, '..', '..', 'package.json'),
    join(__dirname, '..', '..', '..', 'package.json'),
  ];

  for (const candidate of candidates) {
    try {
      const content = readFileSync(candidate, 'utf-8');
      const pkg = JSON.parse(content) as { version?: string };
      if (pkg.version && semver.valid(pkg.version)) {
        return pkg.version;
      }
    } catch {
      // Try next candidate
    }
  }

  return process.env.npm_package_version || 'unknown';
}

/**
 * Whether data written by version `data` is too recent for version `app`: older data
 * is brought up to date by the migrations, newer data cannot be taken back.
 * Archives made before versions were recorded say `unknown` and are accepted.
 */
export function isFromNewerVersion(
  data: string | undefined,
  app: string,
): boolean {
  if (!semver.valid(data) || !semver.valid(app)) return false;
  return semver.gt(data!, app);
}
