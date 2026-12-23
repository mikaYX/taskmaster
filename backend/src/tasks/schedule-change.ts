import type { Task } from '@prisma/client';
import { dayOfColumn } from '../common/utils/date.utils';

/**
 * The parts of a rule that decide its days, whatever their order or the way it is written.
 * Not its DTSTART: the start date of the task is the one that counts.
 */
function normalizedRule(rrule: string | null | undefined): string {
  return (rrule ?? '')
    .toUpperCase()
    .replace(/^DTSTART[^\n]*\n/, '')
    .replace(/^RRULE:/, '')
    .split(';')
    .filter((part) => part && part !== 'INTERVAL=1')
    .map((part) => {
      const [name, value = ''] = part.split('=');
      return `${name}=${value.split(',').sort().join(',')}`;
    })
    .sort()
    .join(';');
}

const FIELDS: {
  [K in keyof Task]?: (value: unknown) => unknown;
} = {
  rrule: (value) => normalizedRule(value as string | null),
  startDate: (value) => dayOfColumn(new Date(value as string)),
  endDate: (value) => (value ? dayOfColumn(new Date(value as string)) : null),
  timezone: (value) => value || 'UTC',
  recurrenceMode: (value) => value || 'ON_SCHEDULE',
  skipWeekends: Boolean,
  skipHolidays: Boolean,
  skipClosures: Boolean,
};

/**
 * Whether an edit moves the days of a task. Its hours and its grace period do not count:
 * they change the deadline of the days already asked for, which must still be met.
 */
export function changesSchedule(
  task: Partial<Task>,
  updates: { [K in keyof Task]?: unknown },
): boolean {
  return (Object.keys(FIELDS) as (keyof typeof FIELDS)[]).some((field) => {
    // Undefined: not edited. An end date or a rule is never cleared by an edit.
    if (updates[field] === undefined) return false;
    const read = FIELDS[field]!;
    return read(updates[field]) !== read(task[field]);
  });
}
