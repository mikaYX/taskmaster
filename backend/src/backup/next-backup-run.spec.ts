import { getNextBackupRun } from './next-backup-run';

describe('getNextBackupRun', () => {
  // Friday 4 December 2026, 10:41 server local time
  const now = new Date(2026, 11, 4, 10, 41);
  const base = {
    scheduleType: 'daily',
    time: '03:00',
    dayOfWeek: 1,
    cron: '0 3 * * *',
  };

  it('returns tomorrow when today’s daily time has passed', () => {
    expect(getNextBackupRun(base, now)).toEqual(new Date(2026, 11, 5, 3, 0));
  });

  it('returns today when the daily time is still ahead', () => {
    expect(getNextBackupRun({ ...base, time: '23:15' }, now)).toEqual(
      new Date(2026, 11, 4, 23, 15),
    );
  });

  it('returns the configured weekday for a weekly schedule', () => {
    expect(getNextBackupRun({ ...base, scheduleType: 'weekly' }, now)).toEqual(
      new Date(2026, 11, 7, 3, 0),
    );
  });

  it('follows the cron expression for a custom schedule', () => {
    expect(
      getNextBackupRun(
        { ...base, scheduleType: 'custom', cron: '30 12 * * *' },
        now,
      ),
    ).toEqual(new Date(2026, 11, 4, 12, 30));
  });

  it('returns null for an invalid schedule', () => {
    expect(getNextBackupRun({ ...base, time: 'nope' }, now)).toBeNull();
    expect(
      getNextBackupRun({ ...base, scheduleType: 'custom', cron: 'nope' }, now),
    ).toBeNull();
  });
});
