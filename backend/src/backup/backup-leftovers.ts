import { readdir, rm, stat } from 'fs/promises';
import { join } from 'path';

/** Longer than the slowest backup step: a job still running is never touched. */
const LEFTOVER_AGE_MS = 6 * 3600_000;

/** Names given by BackupLogicService only: the folder can hold the files of others. */
const WORK_ENTRIES = [
  /^temp_backup_[\w-]+_(DB|FULL)$/,
  /^(restore|validate)_[a-z0-9]{0,12}$/,
  /^backup_[\w-]+_(DB|FULL)\.tar\.gz\.enc\.partial$/,
];
/** Files uploaded for a check, a restore or an import. */
const UPLOADED_ENTRIES = [/^(val_ext_)?[a-f0-9]{32}\.\w+$/, /^import_\d{13}_/];

/** Last change of an entry, or of a file directly in it. */
async function lastChange(path: string): Promise<number> {
  const own = await stat(path);
  if (!own.isDirectory()) return own.mtimeMs;
  const children = await Promise.all(
    (await readdir(path)).map((name) => stat(join(path, name))),
  );
  return Math.max(own.mtimeMs, ...children.map((child) => child.mtimeMs));
}

async function removeOld(
  folder: string,
  patterns: RegExp[],
  now: number,
): Promise<string[]> {
  const removed: string[] = [];
  const names = await readdir(folder).catch(() => [] as string[]);
  for (const name of names) {
    if (!patterns.some((pattern) => pattern.test(name))) continue;
    const path = join(folder, name);
    try {
      if (now - (await lastChange(path)) < LEFTOVER_AGE_MS) continue;
      await rm(path, { recursive: true, force: true });
      removed.push(name);
    } catch {
      // In use, or removed meanwhile: the next pass will see.
    }
  }
  return removed;
}

/**
 * Removes the working files of an interrupted backup or restore. They hold the
 * database unencrypted, and nothing else would ever delete them.
 */
export async function removeBackupLeftovers(
  storageDir: string,
  uploadsDir: string,
  now = Date.now(),
): Promise<string[]> {
  return [
    ...(await removeOld(storageDir, WORK_ENTRIES, now)),
    ...(await removeOld(uploadsDir, UPLOADED_ENTRIES, now)),
  ];
}
