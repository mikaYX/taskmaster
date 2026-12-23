import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { removeBackupLeftovers } from './backup-leftovers';

describe('removeBackupLeftovers', () => {
  const now = Date.now();
  const yesterday = new Date(now - 24 * 3600_000);
  let storage: string;
  let uploads: string;

  const file = (path: string, date: Date) => {
    writeFileSync(path, 'content');
    utimesSync(path, date, date);
  };
  const folder = (path: string, date: Date, childDate = date) => {
    mkdirSync(path);
    file(join(path, 'db.dump'), childDate);
    utimesSync(path, date, date);
  };

  beforeEach(() => {
    storage = mkdtempSync(join(tmpdir(), 'leftovers-'));
    // The default backup folder holds the upload folder: it must survive.
    uploads = join(storage, 'temp_uploads');
    mkdirSync(uploads);
    utimesSync(uploads, yesterday, yesterday);
  });
  afterEach(() => rmSync(storage, { recursive: true, force: true }));

  it('removes the old working files of the application, and only them', async () => {
    const name = 'backup_2026-12-01T03-00-00-000Z_ab12_FULL';
    folder(join(storage, `temp_${name}`), yesterday);
    folder(join(storage, 'restore_k3j9x'), yesterday);
    folder(join(storage, 'validate_k3j9x'), yesterday);
    file(join(storage, `${name}.tar.gz.enc.partial`), yesterday);
    file(join(storage, `${name}.tar.gz.enc`), yesterday);
    folder(join(storage, 'restore_of_my_documents'), yesterday);
    folder(join(storage, 'exports'), yesterday);
    file(join(uploads, `val_ext_${'a'.repeat(32)}.enc`), yesterday);
    file(join(uploads, `${'b'.repeat(32)}.enc`), yesterday);
    file(join(uploads, 'import_1765000000000_x.enc'), yesterday);
    file(join(uploads, 'keep.txt'), yesterday);
    utimesSync(uploads, yesterday, yesterday);

    const removed = await removeBackupLeftovers(storage, uploads, now);

    expect(removed).toHaveLength(7);
    expect(readdirSync(storage).sort()).toEqual([
      `${name}.tar.gz.enc`,
      'exports',
      'restore_of_my_documents',
      'temp_uploads',
    ]);
    expect(readdirSync(uploads)).toEqual(['keep.txt']);
  });

  it('leaves a job in progress alone, even when only its dump file is moving', async () => {
    const running = 'temp_backup_2026-12-23T03-00-00-000Z_ab12_DB';
    folder(join(storage, running), yesterday, new Date(now - 60_000));

    expect(await removeBackupLeftovers(storage, uploads, now)).toEqual([]);
    expect(readdirSync(storage)).toContain(running);
  });

  it('accepts folders that do not exist', async () => {
    await expect(
      removeBackupLeftovers(join(storage, 'a'), join(storage, 'b'), now),
    ).resolves.toEqual([]);
  });
});
