import { AutoBackupJob } from './auto-backup.job';
import { JobRunner } from '../job-runner.service';
import { MemoryJobLock } from '../__mocks__/job-lock';
import { memorySlots } from '../__mocks__/scheduled-slots';

describe('AutoBackupJob default', () => {
  afterEach(() => jest.useRealTimers());

  it.each([undefined, false, true])(
    'keeps backup off by default (enabled=%s)',
    async (enabled) => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 10, 9, 0, 0));
      const backup = {
        createSystemSnapshot: jest.fn().mockResolvedValue({ jobId: 'backup' }),
      };
      const settings = {
        getRawValue: jest.fn(async (key: string) =>
          key === 'backup.enabled' ? enabled : undefined,
        ),
      };
      const runner = new JobRunner(
        new MemoryJobLock() as never,
        settings as never,
      );
      const job = new AutoBackupJob(
        backup as never,
        settings as never,
        runner,
        memorySlots(),
      );
      expect((await job.handleCron()).status).toBe('success');
      expect(backup.createSystemSnapshot).toHaveBeenCalledTimes(
        enabled ? 1 : 0,
      );
      // Marked as scheduled, so that a failure is reported to somebody.
      if (enabled)
        expect(backup.createSystemSnapshot).toHaveBeenCalledWith('FULL', true);
    },
  );
});

describe('AutoBackupJob schedule', () => {
  afterEach(() => jest.useRealTimers());

  /** Every start shares the database, like a server that is stopped and started again. */
  const rows = new Map<string, string>();
  const start = (schedule: Record<string, unknown>) => {
    const createSystemSnapshot = jest.fn().mockResolvedValue({ jobId: 'b' });
    const values: Record<string, unknown> = {
      'backup.enabled': true,
      ...schedule,
    };
    const settings = { getRawValue: async (key: string) => values[key] };
    const job = new AutoBackupJob(
      { createSystemSnapshot } as never,
      settings as never,
      { register: jest.fn() } as never,
      memorySlots(rows),
    );
    const tick = async (now: Date) => {
      jest.setSystemTime(now);
      createSystemSnapshot.mockClear();
      await job.execute();
      return createSystemSnapshot.mock.calls.length;
    };
    return tick;
  };

  beforeEach(() => {
    rows.clear();
    jest.useFakeTimers();
  });

  it.each([
    [
      'weekly',
      {
        'backup.scheduleType': 'weekly',
        'backup.time': '02:30',
        'backup.dayOfWeek': 1,
      },
    ],
    [
      'custom',
      { 'backup.scheduleType': 'custom', 'backup.cron': '30 2 * * 1' },
    ],
  ])('makes the %s backup missed during a stop', async (_type, schedule) => {
    // Monday the 9th at 02:30, then every minute: one backup.
    let tick = start(schedule);
    expect(await tick(new Date(2026, 10, 9, 2, 30))).toBe(1);
    expect(await tick(new Date(2026, 10, 9, 2, 31))).toBe(0);
    expect(await tick(new Date(2026, 10, 10, 2, 30))).toBe(0);

    // Stopped over the next Monday.
    tick = start(schedule);
    expect(await tick(new Date(2026, 10, 16, 7, 4))).toBe(1);
    expect(await tick(new Date(2026, 10, 16, 7, 5))).toBe(0);
  });
});
