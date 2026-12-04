import cronParser from 'cron-parser';

export interface BackupScheduleConfig {
  scheduleType: string;
  time: string;
  dayOfWeek: number;
  cron: string;
}

/**
 * Next date the auto-backup job will match the schedule, in server local time.
 * Returns null when the stored schedule cannot be parsed.
 */
export function getNextBackupRun(
  { scheduleType, time, dayOfWeek, cron }: BackupScheduleConfig,
  now: Date = new Date(),
): Date | null {
  let expression = cron;
  if (scheduleType !== 'custom') {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
    if (!match) return null;
    const day = scheduleType === 'weekly' ? dayOfWeek : '*';
    expression = `${Number(match[2])} ${Number(match[1])} * * ${day}`;
  }
  try {
    return cronParser.parse(expression, { currentDate: now }).next().toDate();
  } catch {
    return null;
  }
}
