import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BackupLogicService } from './backup.logic';
import { SettingsService } from '../settings';
import { EncryptionService } from './encryption.service';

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

  it('should include both supported postgres container names for local backups', () => {
    const candidates = (service as any).getDockerPgDumpContainerCandidates({
      PGHOST: 'localhost',
    });

    expect(candidates).toEqual(['taskmaster_db', 'taskmaster_local_db']);
  });

  it('should prioritize configured and host-based docker containers', () => {
    configGet.mockImplementation((key: string) => {
      if (key === 'BACKUP_DOCKER_CONTAINER') {
        return 'custom_backup_db';
      }

      if (key === 'BACKUP_ENCRYPTION_KEY') {
        return 'test-crypto-key-32-chars-at-least-!!!';
      }

      return undefined;
    });

    const candidates = (service as any).getDockerPgDumpContainerCandidates({
      PGHOST: 'postgres',
    });

    expect(candidates).toEqual([
      'custom_backup_db',
      'postgres',
      'taskmaster_db',
      'taskmaster_local_db',
    ]);
  });

  describe('restore', () => {
    const run = jest.fn();
    const dump = '/tmp/backup/db.dump';
    const restoreArgs = [
      'exec',
      '-i',
      '-e',
      'PGPASSWORD',
      'taskmaster_db',
      'pg_restore',
      '--clean',
      '--if-exists',
      '--no-owner',
      '--exit-on-error',
      '-U',
      'taskmaster',
      '-d',
      'taskmaster',
    ];

    beforeEach(() => {
      configGet.mockImplementation((key: string) =>
        key === 'DATABASE_URL'
          ? 'postgresql://taskmaster:secret@localhost:5432/taskmaster'
          : undefined,
      );
      run.mockReset();
      jest.spyOn(service as any, 'runTool').mockImplementation(run);
    });

    const restore = () => (service as any).restoreDatabase(dump);
    const tooOld = new Error(
      'pg_restore: error: unsupported version (1.16) in file header',
    );

    it('reads the dump with the database container when the host client is older than it', async () => {
      run.mockRejectedValueOnce(tooOld).mockResolvedValueOnce(undefined);

      await restore();

      expect(run).toHaveBeenCalledTimes(2);
      // Dump on stdin, password only through the environment.
      expect(run.mock.calls[1]).toEqual([
        'docker',
        restoreArgs,
        expect.objectContaining({ PGPASSWORD: 'secret' }),
        undefined,
        dump,
      ]);
      expect(restoreArgs.join(' ')).not.toContain('secret');
    });

    it('also falls back when the client is missing', async () => {
      run
        .mockRejectedValueOnce(
          Object.assign(new Error('x'), { code: 'ENOENT' }),
        )
        .mockResolvedValueOnce(undefined);

      await expect(restore()).resolves.toBeUndefined();
    });

    it('does not touch Docker for any other failure', async () => {
      run.mockRejectedValueOnce(
        new Error('pg_restore: error: connection refused'),
      );

      await expect(restore()).rejects.toThrow(
        'Database restore failed: pg_restore: error: connection refused. Check PG_BIN_PATH',
      );
      expect(run).toHaveBeenCalledTimes(1);
    });

    it('moves on to the next container only when the first one does not exist', async () => {
      run
        .mockRejectedValueOnce(tooOld)
        .mockRejectedValueOnce(
          new Error(
            'Error response from daemon: No such container: taskmaster_db',
          ),
        )
        .mockResolvedValueOnce(undefined);

      await restore();

      expect(run.mock.calls[2][1]).toContain('taskmaster_local_db');
    });

    it('stops at a container that ran and failed, instead of restoring over a half restored database', async () => {
      run
        .mockRejectedValueOnce(tooOld)
        .mockRejectedValueOnce(
          new Error('pg_restore: error: could not execute query'),
        );

      await expect(restore()).rejects.toThrow(
        'Docker fallback failed: taskmaster_db: pg_restore: error: could not execute query',
      );
      expect(run).toHaveBeenCalledTimes(2);
    });
  });
});
