import { Injectable } from '@nestjs/common';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { Task } from '@prisma/client';
import {
  addDays,
  addMonths,
  isBefore,
  isAfter,
  addMinutes,
  setDate,
  endOfDay,
  isWeekend,
  subDays,
} from 'date-fns';
import {
  type Day,
  addToDay,
  dayIn,
  dayOfColumn,
  daysBetween,
  isHoliday,
  isPublicHoliday,
  isWeekendDay,
  lastDayOfMonth,
  shiftDateBackward,
  shiftDateForward,
  ShiftRules,
} from '../common/utils/date.utils';
import { RecurrenceService } from './recurrence.service';

export interface VirtualInstance {
  taskId: number;
  date: Date;
  originalDate: Date;
  periodicity: string;
  periodStart?: Date;
  periodEnd?: Date;
  rrule?: string;
  isException?: boolean;
}

export interface FromCompletionContext {
  lastTerminalDate: Date | null;
  hasRunningInstance: boolean;
}

export interface WindowSettings {
  start: string;
  end: string;
}

/** What the closures and the history add to the schedule of one task. */
export interface PlanningRules {
  /** The closure covering this day for this task, if any. */
  closureOn?: (day: Day) => { announcedAt: Date } | undefined;
  /** Occurrences before this keep the days they had, so the history does not move. */
  since?: Date;
}

@Injectable()
export class InstanceService {
  constructor(private readonly recurrenceService: RecurrenceService) {}

  /**
   * computeInstances (Lazy)
   * Generates virtual instances for a task within a given date range.
   * Returns an IterableIterator to allow lazy evaluation.
   */
  *computeInstances(
    task: Task & { overrides?: any[] },
    rangeStart: Date,
    rangeEnd: Date,
    country: string,
    fromCompletionCtx?: FromCompletionContext,
    windowDefaults?: WindowSettings,
    rules: PlanningRules = {},
  ): IterableIterator<VirtualInstance> {
    if (!task.startDate) return;

    const tz = task.timezone || 'UTC';
    const generate = (from: Date, to: Date) =>
      this.getGenerators(
        task,
        from,
        to,
        country,
        fromCompletionCtx,
        windowDefaults,
        rules,
      );

    const since = rules.since && dayIn(rules.since, tz);
    const overrides = new Map<Day, any>();
    for (const ov of task.overrides ?? []) {
      // The past keeps the day it was read with (one day early in the Americas).
      const before = dayIn(ov.originalDate, tz);
      overrides.set(
        since && before < since ? before : dayOfColumn(ov.originalDate),
        ov,
      );
    }

    const seen = new Set<Day>();
    for (const inst of generate(rangeStart, rangeEnd)) {
      const day = dayIn(inst.originalDate, tz);
      seen.add(day);
      const override = overrides.get(day);

      if (override?.action === 'SKIP') continue;
      if (override?.action === 'MOVE' && override.targetDate) {
        moveTo(inst, dayOfColumn(override.targetDate), tz);
        if (inst.date >= rangeStart && inst.date <= rangeEnd) yield inst;
        continue;
      }
      yield inst;
    }

    // Occurrences moved into the range from a day outside of it.
    for (const [day, ov] of overrides) {
      if (ov.action !== 'MOVE' || !ov.targetDate || seen.has(day)) continue;
      const target = dayOfColumn(ov.targetDate);
      const date = fromZonedTime(
        `${target}T${formatInTimeZone(task.startDate, tz, 'HH:mm:ss')}`,
        tz,
      );
      if (date < rangeStart || date > rangeEnd) continue;

      const { start, end } = dayBounds(day, tz);
      let moved: VirtualInstance | undefined;
      for (const inst of generate(start, end)) {
        if (dayIn(inst.originalDate, tz) === day) moved = inst;
      }
      // The schedule changed since: the move was still asked for, so keep that one day.
      const window = windowOf(task, windowDefaults);
      moved ??= {
        taskId: task.id,
        date: addDays(date, daysBetween(target, day)),
        originalDate: addDays(date, daysBetween(target, day)),
        periodicity: 'rrule',
        ...windowOn(day, day, window, tz),
        rrule: task.rrule ?? undefined,
      };
      moveTo(moved, target, tz);
      yield moved;
    }
  }

  private *getGenerators(
    task: Task,
    rangeStart: Date,
    rangeEnd: Date,
    country: string,
    fromCompletionCtx?: FromCompletionContext,
    windowDefaults?: WindowSettings,
    rules: PlanningRules = {},
  ): IterableIterator<VirtualInstance> {
    const t = task as any;
    if (t.rrule) {
      if (t.recurrenceMode === 'FROM_COMPLETION' && fromCompletionCtx) {
        yield* this.generateFromCompletion(
          task,
          rangeStart,
          rangeEnd,
          country,
          fromCompletionCtx,
          windowDefaults,
          rules,
        );
      } else {
        yield* this.generateRRule(
          task,
          rangeStart,
          rangeEnd,
          country,
          windowDefaults,
          rules,
        );
      }
    }
  }

  private *generateRRule(
    task: Task,
    rangeStart: Date,
    rangeEnd: Date,
    country: string,
    windowDefaults?: WindowSettings,
    rules: PlanningRules = {},
  ): IterableIterator<VirtualInstance> {
    const rrule = task.rrule;
    if (!rrule) return;

    const tz = task.timezone || 'UTC';
    const window = windowOf(task, windowDefaults);
    const freq = rrule.match(/FREQ=([A-Z]+)/i)?.[1].toUpperCase() ?? 'DAILY';
    const spansDays = ['WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq);
    const since = rules.since && dayIn(rules.since, tz);

    const isOff = (day: Day) =>
      (task.skipWeekends && isWeekendDay(day)) ||
      (task.skipHolidays && isPublicHoliday(country, day)) ||
      !!rules.closureOn?.(day);

    const scheduled = (from: Date, to: Date) =>
      this.recurrenceService
        .getInstancesInRange(rrule, new Date(task.startDate), from, to, tz)
        .filter(
          (d) => !task.activeUntil || !isAfter(d, new Date(task.activeUntil)),
        );

    // An occurrence scheduled during the days off just before the range is postponed into it.
    let from = rangeStart;
    if (spansDays) {
      const first = dayIn(rangeStart, tz);
      const open = nextDay(addToDay(first, -1), -1, isOff);
      from = subDays(rangeStart, daysBetween(open, first) - 1);
    }

    for (const date of scheduled(from, rangeEnd)) {
      const day = dayIn(date, tz);
      let start = day;
      let end = day;

      if (since && day < since) {
        const legacy = legacyPeriod(task, date, freq, country);
        if (!legacy) continue;
        start = dayIn(legacy.start, tz);
        end = dayIn(legacy.end, tz);
        // Its deadline can still be ahead, so it does follow the closures.
        const lastDay = lastDayOfPeriod(day, freq, task);
        if (spansDays && lastDay >= since) {
          end = this.deadlineDay(lastDay, start, isOff, window, tz, rules);
        }
      } else if (!spansDays) {
        if (isOff(day)) continue;
      } else {
        const lastDay = lastDayOfPeriod(day, freq, task);
        start = nextDay(day, 1, isOff);

        if (start !== day) {
          // One status per task and per day: the latest one scheduled takes the day.
          const { end: until } = dayBounds(start, tz);
          if (scheduled(date, until).some((d) => dayIn(d, tz) > day)) continue;
        }

        if (start <= nextDay(lastDay, -1, isOff)) {
          end = this.deadlineDay(lastDay, start, isOff, window, tz, rules);
        } else {
          // Nothing but days off: postponed after its period, with as many days to do it.
          if (task.activeUntil && start > dayOfColumn(task.activeUntil))
            continue;
          end = addToDay(start, Math.max(0, daysBetween(day, lastDay)));
          const { end: until } = dayBounds(end, tz);
          const next = scheduled(date, until).find((d) => dayIn(d, tz) > start);
          if (next) end = addToDay(dayIn(next, tz), -1);
          end = maxDay(start, nextDay(end, -1, isOff));
        }
      }

      const shifted = start === day ? date : onDay(date, start, tz);
      if (from < rangeStart && date < rangeStart && shifted < rangeStart)
        continue;

      const period = windowOn(start, end, window, tz);
      period.periodEnd = this.withGrace(period.periodEnd, task, tz, rules);

      yield {
        taskId: task.id,
        date: shifted,
        originalDate: date,
        periodicity: 'rrule',
        ...period,
        rrule,
      };
    }
  }

  /**
   * Last working day to do it, at or before `lastDay`. A closure announced after that
   * day (snow, power cut) cannot ask for the work to have been done: it moves the
   * deadline to the reopening instead.
   */
  private deadlineDay(
    lastDay: Day,
    start: Day,
    isOff: (day: Day) => boolean,
    window: WindowSettings,
    tz: string,
    rules: PlanningRules,
  ): Day {
    const end = nextDay(lastDay, -1, isOff);
    const { periodEnd } = windowOn(end, end, window, tz);
    for (let day = addToDay(end, 1); day <= lastDay; day = addToDay(day, 1)) {
      const closure = rules.closureOn?.(day);
      if (closure && closure.announcedAt >= periodEnd) {
        return nextDay(lastDay, 1, isOff);
      }
    }
    return maxDay(start, end);
  }

  /** The time given after the end of the window, on top of it. */
  private withGrace(
    windowEnd: Date,
    task: Task,
    tz: string,
    rules: PlanningRules,
  ): Date {
    if (!task.dueOffset || task.dueOffset <= 0) return windowEnd;
    return this.afterClosure(addMinutes(windowEnd, task.dueOffset), tz, rules);
  }

  /** The same time on the first day open again, when the instant is in a closure. */
  private afterClosure(date: Date, tz: string, rules: PlanningRules): Date {
    const day = dayIn(date, tz);
    const open = nextDay(day, 1, (d) => !!rules.closureOn?.(d));
    return open === day ? date : onDay(date, open, tz);
  }

  /**
   * FROM_COMPLETION: yields at most 1 instance.
   * Anchor = lastTerminalDate ?? task.startDate.
   * If a RUNNING instance exists, yields nothing (wait for completion).
   * It is due within the window of its day, like any other occurrence.
   */
  private *generateFromCompletion(
    task: Task,
    rangeStart: Date,
    rangeEnd: Date,
    country: string,
    ctx: FromCompletionContext,
    windowDefaults?: WindowSettings,
    rules: PlanningRules = {},
  ): IterableIterator<VirtualInstance> {
    const t = task as any;
    if (!t.rrule) return;

    // Block if an instance is still RUNNING
    if (ctx.hasRunningInstance) return;

    const anchor = ctx.lastTerminalDate ?? new Date(task.startDate);
    const timezone = t.timezone || 'UTC';

    // If First Run (no history), we want the first valid occurrence >= startDate.
    // If History exists, we want the next valid occurrence AFTER history date.
    // The RecurrenceService will handle this distinction based on whether anchor is StartDate or LastTerminal.
    // Actually, logic is cleaner if we just ask: Next Occurrence relative to Anchor.
    // But for First Run: Anchor = StartDate.
    //    If StartDate matches RRule -> Return StartDate.
    //    If not -> Return Next.
    // For History: Anchor = LastTerminal.
    //    Return Next (strictly after).

    const isFirstRun = ctx.lastTerminalDate === null;

    const window = windowOf(task, windowDefaults);
    const since = rules.since && dayIn(rules.since, timezone);
    const isClosed = (day: Day) => !!rules.closureOn?.(day);
    const isOff = (day: Day) =>
      (task.skipWeekends && isWeekendDay(day)) ||
      (task.skipHolidays && isPublicHoliday(country, day)) ||
      isClosed(day);

    const occurrence = (from: Date, inclusive: boolean) => {
      const scheduled = this.recurrenceService.getNextFromCompletion(
        t.rrule,
        from,
        timezone,
        inclusive, // Pass context to decide inclusive/exclusive
      );
      if (!scheduled) return null;
      const day = dayIn(scheduled, timezone);
      const open = nextDay(day, 1, since && day < since ? isClosed : isOff);
      const period = windowOn(open, open, window, timezone);
      return {
        scheduled,
        date: open === day ? scheduled : onDay(scheduled, open, timezone),
        periodStart: period.periodStart,
        periodEnd: this.withGrace(period.periodEnd, task, timezone, rules),
      };
    };

    let next = occurrence(anchor, isFirstRun);
    // Restored or put back in service after that date: it is due from that moment on.
    const planned = plannedSince(task);
    if (next && planned && next.periodEnd < planned) {
      next = occurrence(planned, true);
      if (next && next.periodEnd < planned)
        next = occurrence(addDays(planned, 1), true);
    }
    if (!next) return;
    if (isAfter(next.date, rangeEnd) || isBefore(next.date, rangeStart)) return;
    if (task.activeUntil && isAfter(next.date, new Date(task.activeUntil)))
      return;

    yield {
      taskId: task.id,
      date: next.date,
      originalDate: next.scheduled,
      periodicity: 'from_completion',
      periodStart: next.periodStart,
      periodEnd: next.periodEnd,
      rrule: t.rrule,
    };
  }
}

/**
 * When the task was created, restored, put back in service or rescheduled for the last
 * time. What was due before was never asked for: it is neither shown nor missed.
 */
export function plannedSince(task: {
  plannedSince?: Date | null;
}): Date | undefined {
  return task.plannedSince ? new Date(task.plannedSince) : undefined;
}

/** Longest time between the start of an occurrence and the end of its period, in days. */
export function longestPeriod(task: {
  rrule?: string | null;
  dueOffset?: number | null;
}): number {
  const period = /FREQ=YEARLY/i.test(task.rrule ?? '') ? 366 : 31;
  return period + Math.ceil(Math.max(0, task.dueOffset ?? 0) / (24 * 60));
}

/** The day an occurrence is stored and shown under. */
export function occurrenceDay(
  instance: Pick<VirtualInstance, 'date'>,
  task: { timezone?: string | null },
): Day {
  return dayIn(instance.date, task.timezone || 'UTC');
}

/** First and last instant of a day in a time zone. */
export function dayBounds(day: Day, tz: string): { start: Date; end: Date } {
  return {
    start: fromZonedTime(`${day}T00:00:00.000`, tz),
    end: fromZonedTime(`${day}T23:59:59.999`, tz),
  };
}

/** Longest run of days off looked through, so that a wrong closure cannot loop for ever. */
const MAX_DAYS_OFF = 1000;

/** The day itself, or the closest one in this direction that is not off. */
function nextDay(day: Day, step: 1 | -1, isOff: (day: Day) => boolean): Day {
  let current = day;
  for (let i = 0; i < MAX_DAYS_OFF && isOff(current); i++) {
    current = addToDay(current, step);
  }
  return current;
}

const maxDay = (a: Day, b: Day): Day => (a > b ? a : b);

/** The same wall clock time on another day. */
function onDay(date: Date, day: Day, tz: string): Date {
  return fromZonedTime(
    `${day}T${formatInTimeZone(date, tz, 'HH:mm:ss.SSS')}`,
    tz,
  );
}

function lastDayOfPeriod(
  day: Day,
  freq: string,
  task: Pick<Task, 'startDate' | 'endDate'>,
): Day {
  if (freq === 'WEEKLY') return addToDay(day, 6);
  if (freq === 'MONTHLY') return lastDayOfMonth(day);
  if (!task.endDate) return day;
  const until = dayOfColumn(new Date(task.endDate));
  const inYear = (year: number) => {
    const month = `${String(year).padStart(4, '0')}${until.slice(4, 7)}`;
    const last = lastDayOfMonth(`${month}-01`);
    const wanted = `${month}${until.slice(7)}`;
    return wanted > last ? last : wanted;
  };
  const year = Number(day.slice(0, 4));
  const end = inYear(year);
  // From November to January: the period ends the year after it starts.
  return end < day && until > dayOfColumn(new Date(task.startDate))
    ? inYear(year + 1)
    : end;
}

function windowOf(task: Task, defaults?: WindowSettings): WindowSettings {
  const own = task.useGlobalWindowDefaults === false;
  return {
    start: (own && task.windowStartTime) || defaults?.start || '08:00',
    end: (own && task.windowEndTime) || defaults?.end || '18:00',
  };
}

function windowOn(start: Day, end: Day, window: WindowSettings, tz: string) {
  const periodStart = fromZonedTime(`${start}T${window.start}:00`, tz);
  let periodEnd = fromZonedTime(`${end}T${window.end}:00`, tz);
  // A window over midnight (22:00 to 07:00) ends the next morning.
  if (window.start > window.end && periodEnd <= periodStart) {
    periodEnd = fromZonedTime(`${addToDay(end, 1)}T${window.end}:00`, tz);
  }
  return { periodStart, periodEnd };
}

function moveTo(inst: VirtualInstance, target: Day, tz: string): void {
  const days = daysBetween(dayIn(inst.date, tz), target);
  const move = (date: Date) => onDay(date, addToDay(dayIn(date, tz), days), tz);
  inst.date = move(inst.date);
  if (inst.periodStart) inst.periodStart = move(inst.periodStart);
  if (inst.periodEnd) inst.periodEnd = move(inst.periodEnd);
  inst.isException = true;
}

/** The days given to an occurrence before `PlanningRules.since`, kept as they were. */
function legacyPeriod(
  task: Task,
  date: Date,
  freq: string,
  country: string,
): { start: Date; end: Date } | null {
  const rules: ShiftRules = {
    skipWeekends: task.skipWeekends,
    skipHolidays: task.skipHolidays,
    country,
  };
  let last = date;
  if (freq === 'WEEKLY') last = addDays(date, 6);
  else if (freq === 'MONTHLY') last = endOfDay(setDate(addMonths(date, 1), 0));
  else if (freq === 'YEARLY')
    last = getYearlyEndDate(task.endDate, date.getFullYear()) || date;
  else {
    const off =
      (rules.skipWeekends && isWeekend(date)) ||
      (rules.skipHolidays && isHoliday(country, date));
    return off ? null : { start: date, end: date };
  }
  const start = shiftDateForward(date, rules);
  const end = shiftDateBackward(last, rules);
  return isAfter(start, end) ? null : { start, end };
}

function getYearlyEndDate(endDate: Date | null, year: number): Date | null {
  if (!endDate) return null;
  const d = new Date(endDate);
  d.setFullYear(year);
  return endOfDay(d);
}
