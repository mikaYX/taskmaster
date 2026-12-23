import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BackupLogicService } from './backup.logic';
import { SettingsService } from '../settings';
import { EncryptionService } from './encryption.service';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { getPgBinaryPath } from '../config/app-paths';

describe('Backup Docker fallback', () => {
  let service: BackupLogicService;
  const configGet = jest.fn();

  beforeEach(async () => {
    configGet.mockImplementation((key: string) => {
      if (key === 'BACKUP_ENCRYPTION_KEY') {
        return 'test-crypto-key-32-chars-at-least-!!!';
      }

      return undefined;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BackupLogicService,
        {
          provide: ConfigService,
          useValue: {
            get: configGet,
          },
        },
        {
          provide: SettingsService,
          useValue: {
            getRawValue: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: EncryptionService,
          useValue: {
            createEncryptStream: jest.fn(),
            createDecryptStream: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<BackupLogicService>(BackupLogicService);
  });

  afterEach(() => {
    configGet.mockReset();
  });

  const portsOf = (ports: Record<string, string[]>) =>
    jest
      .spyOn(service as any, 'publishedPorts')
      .mockImplementation(async (...[name]: unknown[]) => {
        const found = ports[name as string];
        if (!found)
          throw new Error(
            `Error response from daemon: No such container: ${String(name)}`,
          );
        return found;
      });

  it('only takes a usual container that publishes the port of the database in use', async () => {
    portsOf({ taskmaster_db: ['5433'], taskmaster_local_db: ['5432'] });

    expect(
      await (service as any).getDatabaseContainers({ PGHOST: 'localhost' }),
    ).toEqual({
      containers: ['taskmaster_local_db'],
      refused: ['taskmaster_db: does not publish port 5432 of DATABASE_URL'],
    });
    expect(
      await (service as any).getDatabaseContainers({
        PGHOST: '127.0.0.1',
        PGPORT: '55432',
      }),
    ).toMatchObject({ containers: [] });
  });

  it('uses the configured container and no other', async () => {
    configGet.mockImplementation((key: string) =>
      key === 'BACKUP_DOCKER_CONTAINER' ? 'custom_backup_db' : undefined,
    );

    expect(
      await (service as any).getDatabaseContainers({ PGHOST: 'localhost' }),
    ).toEqual({ containers: ['custom_backup_db'], refused: [] });
  });

  it('never replaces a remote database by a local container', async () => {
    const ports = portsOf({ taskmaster_db: ['5432'] });

    expect(
      await (service as any).getDatabaseContainers({
        PGHOST: 'db.example.org',
      }),
    ).toEqual({ containers: ['db.example.org'], refused: [] });
    expect(ports).not.toHaveBeenCalled();
  });

  describe('restore', () => {
    const run = jest.fn();
    let folder: string;
    let dump: string;

    beforeEach(() => {
      folder = mkdtempSync(join(tmpdir(), 'docker-fallback-'));
      dump = join(folder, 'db.dump');
      configGet.mockImplementation((key: string) =>
        key === 'DATABASE_URL'
          ? 'postgresql://taskmaster:secret@localhost:5432/taskmaster'
          : undefined,
      );
      run.mockReset();
      jest.spyOn(service as any, 'runTool').mockImplementation(run);
      portsOf({ taskmaster_db: ['5432'] });
    });
    afterEach(() => rmSync(folder, { recursive: true, force: true }));

    const restore = () => (service as any).restoreDatabase(dump);
    // A full path where PostgreSQL is installed, as on Windows.
    const pgRestore = getPgBinaryPath('pg_restore');
    const hostPsql = getPgBinaryPath('psql');
    const tooOld = new Error(
      'pg_restore: error: unsupported version (1.16) in file header',
    );
    const missing = (path: string) =>
      Object.assign(new Error(`spawn ${path} ENOENT`), {
        code: 'ENOENT',
        path,
      });

    it('writes the whole SQL first, then replays it in one transaction it commits itself', async () => {
      await restore();

      expect(run).toHaveBeenCalledTimes(2);
      const [[restoreTool, restoreArgs], [psql, psqlArgs]] = run.mock.calls;
      expect(restoreTool).toBe(pgRestore);
      expect(restoreArgs).toEqual([
        '--no-owner',
        '--exit-on-error',
        '--schema',
        'public',
        '--file',
        `${dump}.sql`,
        dump,
      ]);
      expect(psql).toBe(hostPsql);
      expect(psqlArgs).toEqual(
        expect.arrayContaining(['ON_ERROR_STOP=1', 'BEGIN', `${dump}.sql`]),
      );
      // Not --single-transaction: it commits whatever was read when a stream is cut.
      expect(psqlArgs).not.toContain('--single-transaction');
      expect(readFileSync(`${dump}.sql`, 'utf8').trimEnd()).toMatch(/COMMIT;$/);
      expect(
        JSON.stringify(run.mock.calls.map(([, args]) => args)),
      ).not.toContain('secret');
    });

    it('works in the schema named by DATABASE_URL', async () => {
      configGet.mockImplementation((key: string) =>
        key === 'DATABASE_URL'
          ? 'postgresql://taskmaster:secret@localhost:5432/shared?schema=tm'
          : undefined,
      );

      await restore();

      expect(run.mock.calls[0][1]).toEqual(
        expect.arrayContaining(['--schema', 'tm']),
      );
      expect(readFileSync(`${dump}.sql`, 'utf8')).toContain('"tm"."users"');
    });

    it('reads the dump with the database container when the host client is older than it', async () => {
      run.mockRejectedValueOnce(tooOld).mockResolvedValue(undefined);

      await restore();

      expect(run).toHaveBeenCalledTimes(3);
      const [, toSql, replay] = run.mock.calls;
      expect(toSql[0]).toBe('docker');
      expect(toSql[1].slice(0, 4)).toEqual([
        'exec',
        '-i',
        'taskmaster_db',
        'pg_restore',
      ]);
      expect(toSql.slice(3)).toEqual([`${dump}.sql`, dump]);
      // SQL on stdin, password only through the environment.
      expect(replay[1].slice(0, 6)).toEqual([
        'exec',
        '-i',
        '-e',
        'PGPASSWORD',
        'taskmaster_db',
        'psql',
      ]);
      expect(replay[1].slice(-6)).toEqual([
        '--username',
        'taskmaster',
        '--dbname',
        'taskmaster',
        '--file',
        '-',
      ]);
      expect(replay[2]).toMatchObject({ PGPASSWORD: 'secret' });
      expect(replay.slice(3)).toEqual([undefined, `${dump}.sql`]);
      expect(JSON.stringify([toSql[1], replay[1]])).not.toContain('secret');
    });

    it('also falls back when the client is missing', async () => {
      run
        .mockRejectedValueOnce(missing(pgRestore))
        .mockResolvedValue(undefined);

      await expect(restore()).resolves.toBeUndefined();
      expect(run.mock.calls[1][0]).toBe('docker');
    });

    it('still restores, in one transaction, on a server without psql', async () => {
      run
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(missing(hostPsql))
        .mockResolvedValueOnce(undefined);

      await restore();

      expect(run.mock.calls[2][0]).toBe(pgRestore);
      expect(run.mock.calls[2][1]).toEqual(
        expect.arrayContaining(['--clean', '--single-transaction', dump]),
      );
    });

    it('does not touch Docker for any other failure', async () => {
      run.mockRejectedValueOnce(
        new Error('pg_restore: error: connection refused'),
      );

      await expect(restore()).rejects.toThrow(
        'Database restore failed, nothing was changed: pg_restore: error: connection refused. Check PG_BIN_PATH',
      );
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('does not restore anywhere when no container is the database in use', async () => {
      portsOf({ taskmaster_db: ['5433'], taskmaster_local_db: ['5434'] });
      run.mockRejectedValueOnce(tooOld);

      await expect(restore()).rejects.toThrow(
        'taskmaster_db: does not publish port 5432 of DATABASE_URL',
      );
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('moves on to the next container only when the first one is gone', async () => {
      portsOf({ taskmaster_db: ['5432'], taskmaster_local_db: ['5432'] });
      run
        .mockRejectedValueOnce(tooOld)
        .mockRejectedValueOnce(
          new Error(
            'Error response from daemon: No such container: taskmaster_db',
          ),
        )
        .mockResolvedValue(undefined);

      await restore();

      expect(run.mock.calls[2][1]).toContain('taskmaster_local_db');
    });

    it('stops at a container that ran and failed', async () => {
      portsOf({ taskmaster_db: ['5432'], taskmaster_local_db: ['5432'] });
      run
        .mockRejectedValueOnce(tooOld)
        .mockRejectedValueOnce(new Error('psql: error: deadlock detected'));

      await expect(restore()).rejects.toThrow(
        'Docker fallback failed: taskmaster_db: psql: error: deadlock detected',
      );
      expect(run).toHaveBeenCalledTimes(2);
    });
  });
});
