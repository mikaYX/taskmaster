import { BackupOutcomeService } from './backup-outcome.service';

describe('BackupOutcomeService', () => {
  const audit = { log: jest.fn() };
  const inbox = { notify: jest.fn() };
  const findMany = jest.fn();
  const secrets = { maskFormerEntries: jest.fn() };
  const service = new BackupOutcomeService(
    audit as never,
    inbox as never,
    { client: { user: { findMany } } } as never,
    secrets as never,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    findMany.mockResolvedValue([{ id: 1 }, { id: 7 }]);
  });

  it('records a failed scheduled backup and tells every super admin', async () => {
    await service.report({
      name: 'create',
      data: { type: 'FULL', scheduled: true },
      error: 'pg_dump failed: disk full',
    });

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SYSTEM_BACKUP_FAILURE',
        severity: 'CRITICAL',
        details: {
          type: 'FULL',
          scheduled: true,
          error: 'pg_dump failed: disk full',
        },
      }),
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { role: 'SUPER_ADMIN', deletedAt: null },
      }),
    );
    expect(inbox.notify.mock.calls.map(([id]) => id)).toEqual([1, 7]);
    expect(inbox.notify.mock.calls[0][1]).toMatchObject({
      type: 'backup.failed',
      body: 'pg_dump failed: disk full',
      url: '/backups',
    });
  });

  it('does not notify for a backup started by hand', async () => {
    await service.report({ name: 'create', data: { type: 'DB' }, error: 'x' });

    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(inbox.notify).not.toHaveBeenCalled();
  });

  it('records a successful backup with its file', async () => {
    await service.report({
      name: 'create',
      data: { type: 'DB', scheduled: true },
      result: { filename: 'backup_x_DB.tar.gz.enc' },
    });

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SYSTEM_BACKUP_SUCCESS',
        target: 'backup_x_DB.tar.gz.enc',
      }),
    );
    expect(inbox.notify).not.toHaveBeenCalled();
  });

  it('writes a restore again in the restored log, naming its author without linking an account', async () => {
    await service.report({
      name: 'restore',
      data: { filename: 'a.enc', requestedBy: 'admin' },
      result: {
        backupVersion: '1.2.3',
        backupDate: '2026-12-01',
        migrationsPending: false,
        filesIncomplete: true,
      },
    });

    const [entry] = audit.log.mock.calls[0];
    expect(entry).toMatchObject({
      action: 'SYSTEM_BACKUP_RESTORED',
      actorName: 'admin',
      target: 'a.enc',
      details: {
        backupVersion: '1.2.3',
        migrationsPending: false,
        filesIncomplete: true,
      },
    });
    expect(entry).not.toHaveProperty('actorId');
    // The log of a former version came back with the archive.
    expect(secrets.maskFormerEntries).toHaveBeenCalledTimes(1);
  });

  it('never throws', async () => {
    findMany.mockRejectedValue(new Error('database down'));

    await expect(
      service.report({
        name: 'create',
        data: { type: 'FULL', scheduled: true },
        error: 'x',
      }),
    ).resolves.toBeUndefined();
  });
});
