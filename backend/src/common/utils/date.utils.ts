import {
  addDays,
  isWeekend as isWeekendFns,
  startOfWeek,
  subDays,
} from 'date-fns';
import { formatInTimeZone, fromZonedTime, toZonedTime } from 'date-fns-tz';
import Holidays from 'date-holidays';

// ==================== CONFIGURATION ====================

const COUNTRY_TIMEZONE: Record<string, string> = {
  FR: 'Europe/Paris',
  US: 'America/New_York', // Default US TZ for now
  GB: 'Europe/London',
  ES: 'Europe/Madrid',
  DE: 'Europe/Berlin',
  RO: 'Europe/Bucharest',
  TN: 'Africa/Tunis',
  CH: 'Europe/Zurich',
  TR: 'Europe/Istanbul',
};

const COUNTRY_TO_HOLIDAY_CODE: Record<string, string> = {
  UK: 'GB',
};

const WEEK_STARTS: Record<string, 0 | 1 | 6> = {
  US: 0, // Sunday
  CA: 0,
  MX: 0,
  // Default is 1 (Monday) for ISO/Europe
};

// ==================== BASIC HELPERS ====================

export function getTimeZoneForCountry(country: string): string {
  return COUNTRY_TIMEZONE[country] || 'UTC';
}

export function nowInTimeZone(country: string): Date {
  getTimeZoneForCountry(country);
  const now = new Date();
  // This is tricky in JS. We usually want the "Wall Clock" time components.
  // Ideally we keep everything in UTC or Dates, but for "Is today holiday?", inputs are usually Dates.
  return now;
}

export function applyTimeInZone(
  date: Date,
  timeStr: string,
  timezone: string,
): Date {
  const [hours, minutes] = timeStr.split(':').map(Number);
  const zoned = toZonedTime(date, timezone);
  zoned.setHours(hours, minutes, 0, 0);
  return fromZonedTime(zoned, timezone);
}

// ==================== HOLIDAYS & WEEKENDS ====================

const hdCache = new Map<string, Holidays>();

function getHolidayEngine(country: string): Holidays | null {
  const code = COUNTRY_TO_HOLIDAY_CODE[country] || country;
  if (!hdCache.has(code)) {
    try {
      const hd = new Holidays(code);
      hdCache.set(code, hd);
    } catch (e) {
      console.warn(`Could not load holidays for ${country}: ${e.message}`);
      hdCache.set(code, null as any);
    }
  }
  return hdCache.get(code) || null;
}

export function isHoliday(country: string, date: Date): boolean {
  const hd = getHolidayEngine(country);
  if (!hd) return false;
  // ensure we check the date part
  const res = hd.isHoliday(date);
  return !!res; // returns array or false
}

export function isWeekend(date: Date): boolean {
  return isWeekendFns(date);
}

export function isBusinessDay(country: string, date: Date): boolean {
  if (isWeekend(date)) return false;
  if (isHoliday(country, date)) return false;
  return true;
}

// ==================== ANCHORING LOGIC ====================

export function getWeekStart(country: string, date: Date): Date {
  const weekStartDay = WEEK_STARTS[country] ?? 1; // Default Monday
  return startOfWeek(date, { weekStartsOn: weekStartDay });
}

// ==================== CALENDAR DAYS ====================

/** A calendar day, 'YYYY-MM-DD'. Never tied to the time zone of the server. */
export type Day = string;

/** The day an instant falls on, for someone in this time zone. */
export function dayIn(date: Date, timezone: string): Day {
  return formatInTimeZone(date, timezone, 'yyyy-MM-dd');
}

/** The day of a `@db.Date` column, which Prisma reads as midnight UTC. */
export function dayOfColumn(date: Date): Day {
  return date.toISOString().slice(0, 10);
}

/** The value to write in a `@db.Date` column. */
export function columnOfDay(day: Day): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export function addToDay(day: Day, amount: number): Day {
  const date = columnOfDay(day);
  date.setUTCDate(date.getUTCDate() + amount);
  return dayOfColumn(date);
}

export function daysBetween(from: Day, to: Day): number {
  return Math.round((+columnOfDay(to) - +columnOfDay(from)) / 86_400_000);
}

export function lastDayOfMonth(day: Day): Day {
  const date = columnOfDay(day);
  return dayOfColumn(
    new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)),
  );
}

export function isWeekendDay(day: Day): boolean {
  return [0, 6].includes(columnOfDay(day).getUTCDay());
}

const publicHolidays = new Map<string, boolean>();

/**
 * Public holidays only, like the list shown in the settings: Halloween or Tax Day
 * are in the library too, but nobody is off work.
 */
export function isPublicHoliday(country: string, day: Day): boolean {
  const key = `${country}:${day}`;
  let result = publicHolidays.get(key);
  if (result === undefined) {
    // Noon, so that a holiday starting the evening before is on the right day.
    const noon = fromZonedTime(
      `${day}T12:00:00`,
      getTimeZoneForCountry(country),
    );
    const found = getHolidayEngine(country)?.isHoliday(noon);
    result = Array.isArray(found) && found.some((h) => h.type === 'public');
    publicHolidays.set(key, result);
  }
  return result;
}

// ==================== SHIFTING LOGIC ====================
//
// Used only for the occurrences older than `PlanningRules.since` (see instance.service.ts).
// They read the weekday in the time zone of the server, which is wrong, but changing the
// days of the past would mark tasks as missed after the fact.

export interface ShiftRules {
  skipWeekends: boolean;
  skipHolidays: boolean;
  country: string;
}

/**
 * Shifts a start date forward if it falls on a skipped day.
 */
export function shiftDateForward(date: Date, rules: ShiftRules): Date {
  let current = new Date(date);
  let safety = 0;
  while (safety < 366) {
    // 1. Check Weekend
    if (rules.skipWeekends && isWeekend(current)) {
      current = addDays(current, 1);
      safety++;
      // Loop again to re-check if new day is also weekend/holiday
      continue;
    }

    // 2. Check Holiday
    if (rules.skipHolidays && isHoliday(rules.country, current)) {
      current = addDays(current, 1);
      safety++;
      continue;
    }

    break;
  }
  return current;
}

/**
 * Shifts an end date backward if it falls on a skipped day.
 */
export function shiftDateBackward(date: Date, rules: ShiftRules): Date {
  let current = new Date(date);
  let safety = 0;
  while (safety < 366) {
    if (rules.skipWeekends && isWeekend(current)) {
      current = subDays(current, 1);
      safety++;
      continue;
    }

    if (rules.skipHolidays && isHoliday(rules.country, current)) {
      current = subDays(current, 1);
      safety++;
      continue;
    }

    break;
  }
  return current;
}
