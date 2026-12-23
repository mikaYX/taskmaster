import { Injectable, Logger } from '@nestjs/common';
import { type Options, RRule } from 'rrule';

/**
 * Building a formatter costs far more than using it, and a range reads thousands of dates:
 * one is kept per time zone. Throws on an unknown zone, which is then not kept.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function wallClockFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      fractionalSecondDigits: 3,
      hour12: false,
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
}

const DAY_MS = 86_400_000;

/**
 * A later start giving the same occurrences in the range. The library walks through the
 * rule from its start, so a task would cost more every month it lives. The start only
 * moves by whole intervals, and stays one interval before the range.
 */
export function startNearRange(
  rule: Partial<Options>,
  start: Date,
  rangeStart: Date,
): Date {
  const interval = rule.interval ?? 1;
  // Counted from the first occurrence, or chosen by rank among them.
  if (rule.count || rule.bysetpos || interval < 1) return start;

  if (rule.freq === RRule.DAILY || rule.freq === RRule.WEEKLY) {
    const step = interval * (rule.freq === RRule.WEEKLY ? 7 : 1) * DAY_MS;
    const steps = Math.floor((+rangeStart - +start) / step) - 1;
    return steps > 0 ? new Date(+start + steps * step) : start;
  }

  if (rule.freq === RRule.MONTHLY || rule.freq === RRule.YEARLY) {
    // The 29th, 30th and 31st do not exist every month.
    if (start.getUTCDate() > 28) return start;
    const step = interval * (rule.freq === RRule.YEARLY ? 12 : 1);
    const months =
      (rangeStart.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      (rangeStart.getUTCMonth() - start.getUTCMonth());
    const steps = Math.floor(months / step) - 1;
    if (steps <= 0) return start;
    const moved = new Date(start);
    moved.setUTCMonth(start.getUTCMonth() + steps * step);
    return moved;
  }

  return start;
}

/** Without a whole interval of at least one, the library never moves forward. */
export const isStepping = ({ interval = 1 }: Partial<Options>): boolean =>
  Number.isInteger(interval) && interval >= 1;

/** Every 28 years, the same dates fall on the same days of the week. */
const CALENDAR_CYCLE_MS = 28 * 365.25 * DAY_MS;

/** The same day in one of the last years the library knows: same weekday, same leap years. */
function nearTheLastYear(start: Date): Date {
  for (let year = 9943; ; year++) {
    const moved = new Date(start);
    moved.setUTCFullYear(year);
    if (
      (year - start.getUTCFullYear()) % 4 === 0 &&
      moved.getUTCDay() === start.getUTCDay()
    )
      return moved;
  }
}

/**
 * Whether a rule gives a date in the 28 years after its start. For the 30th of February,
 * the library goes on until the year 9999, and for ever with an interval below one: the
 * whole server waits meanwhile. So the first date is looked for from the same day of its
 * last years, where there is little left to go through.
 */
export function givesDates(rule: Partial<Options>, start: Date): boolean {
  if (!isStepping(rule)) return false;
  const dtstart = nearTheLastYear(start);
  const first = new RRule({
    ...rule,
    dtstart,
    until: null,
    count: null,
  }).after(dtstart, true);
  return !!first && +first - +dtstart < CALENDAR_CYCLE_MS;
}

const MAX_KNOWN_RULES = 5000;

@Injectable()
export class RecurrenceService {
  private readonly logger = new Logger(RecurrenceService.name);
  /** The same rules are read again at each audit and for each board. */
  private readonly knownRules = new Map<string, boolean>();

  /** False when nothing can be scheduled before `end`: the library is then not asked. */
  private canGiveDates(
    rrule: string,
    rule: Partial<Options>,
    start: Date,
    end = start,
  ): boolean {
    const key = `${+start} ${rrule}`;
    let known = this.knownRules.get(key);
    if (known === undefined) {
      known = givesDates(rule, start);
      if (this.knownRules.size >= MAX_KNOWN_RULES) this.knownRules.clear();
      this.knownRules.set(key, known);
    }
    // Beyond 28 years, a very rare rule can still give one.
    return known || (isStepping(rule) && +end - +start >= CALENDAR_CYCLE_MS);
  }

  /**
   * Preview upcoming occurrences for an RRule
   */
  getPreview(
    rruleString: string,
    startDate: Date,
    timezone: string,
    limit: number = 10,
  ): Date[] {
    try {
      // 1. Convert DB/API UTC date to "Local" time in target timezone
      // RRule works on "floating" local times.
      // e.g. 9am UTC -> 10am Paris (if winter). RRule needs 10am to generate 10am occurrences.
      const zonedStart = this.toZonedTimeSafe(startDate, timezone);

      const options = RRule.parseString(rruleString);
      options.dtstart = zonedStart;
      if (!this.canGiveDates(rruleString, options, zonedStart)) return [];

      const rule = new RRule(options);

      // 2. Generate dates (these are "local" to the timezone)
      const localDates = rule.all((d, i) => (i || 0) < limit);

      // 3. Convert back to UTC for storage/API
      return localDates.map((d) => this.fromZonedTimeSafe(d, timezone));
    } catch (error) {
      this.logger.error(`Failed to parse RRule: ${rruleString}`, error);
      return [];
    }
  }

  /**
   * Generate instances between range
   */
  getInstancesInRange(
    rruleString: string,
    startDate: Date,
    rangeStart: Date,
    rangeEnd: Date,
    timezone: string,
  ): Date[] {
    try {
      // Validation
      if (!this.isValidTimezone(timezone)) {
        this.logger.warn(`Invalid timezone: ${timezone}, falling back to UTC`);
        timezone = 'UTC';
      }

      const zonedStart = this.toZonedTimeSafe(startDate, timezone);

      // Range must also be converted to compare with local RRule dates?
      // Actually, RRule.between takes dates. If we pass UTC dates to a local-based RRule, it confuses it?
      // Yes. RRule instance is "local". `between` args should be in same "scale".
      // So we convert range to zoned time too.
      const zonedRangeStart = this.toZonedTimeSafe(rangeStart, timezone);
      const zonedRangeEnd = this.toZonedTimeSafe(rangeEnd, timezone);

      const options = RRule.parseString(rruleString);
      const dtstart = startNearRange(options, zonedStart, zonedRangeStart);
      options.dtstart = dtstart;
      if (!this.canGiveDates(rruleString, options, dtstart, zonedRangeEnd))
        return [];

      const rule = new RRule(options);

      const localDates = rule.between(zonedRangeStart, zonedRangeEnd, true);

      return localDates.map((d) => this.fromZonedTimeSafe(d, timezone));
    } catch (error) {
      this.logger.error(`Failed to generate instances for range`, error);
      return [];
    }
  }

  private isValidTimezone(tz: string): boolean {
    try {
      wallClockFormatter(tz);
      return true;
    } catch {
      return false;
    }
  }

  // Helper to get a UTC date whose components match the Wall Clock time in the target timezone.
  // E.g. 09:00 Paris -> 09:00 UTC
  private toZonedTimeSafe(date: Date, timezone: string): Date {
    const parts = wallClockFormatter(timezone).formatToParts(date);
    const p: any = {};
    parts.forEach(({ type, value }) => {
      if (type !== 'literal') p[type] = parseInt(value, 10);
    });

    // Handle explicit 24h edge case if necessary, but Intl usually 0-23
    if (p.hour === 24) p.hour = 0;

    return new Date(
      Date.UTC(
        p.year,
        p.month - 1,
        p.day,
        p.hour,
        p.minute,
        p.second,
        p.fractionalSecond || 0,
      ),
    );
  }

  // Reverse of toZonedTimeSafe.
  // Given a date whose UTC components represent the Wall Clock time in TZ,
  // find the actual UTC timestamp.
  private fromZonedTimeSafe(date: Date, timezone: string): Date {
    // Iterative approximation
    // 1. Guess UTC = date (treating date's UTC components as the timestamp)
    // This is usually off by the timezone offset.
    let guess = new Date(date);

    // Limit iterations to avoid infinite loops in weird cases
    for (let i = 0; i < 3; i++) {
      const actualLocal = this.toZonedTimeSafe(guess, timezone);
      const diff = actualLocal.getTime() - date.getTime();

      if (diff === 0) return guess;

      // Adjust guess
      guess = new Date(guess.getTime() - diff);
    }
    return guess;
  }

  /**
   * FROM_COMPLETION: compute next occurrence by applying the rrule interval
   * once from the anchor date (lastCompletedAt or startDate).
   */
  /**
   * FROM_COMPLETION: compute next occurrence.
   * @param isFirstRun If true, we look for first occurrence >= anchor. If false, we look for first occurrence > anchor.
   */
  getNextFromCompletion(
    rruleString: string,
    anchorDate: Date,
    timezone: string,
    isFirstRun: boolean = false,
  ): Date | null {
    try {
      if (!this.isValidTimezone(timezone)) {
        timezone = 'UTC';
      }

      const zonedAnchor = this.toZonedTimeSafe(anchorDate, timezone);

      const options = RRule.parseString(rruleString);
      options.dtstart = zonedAnchor;
      if (!this.canGiveDates(rruleString, options, zonedAnchor)) return null;

      // If strictly from completion (isFirstRun=false), we want dates AFTER anchor.
      // But RRule.after() is exclusive? or inclusive?
      // RRule.after(dt, inc=false) -> strict after.
      // RRule.after(dt, inc=true) -> inclusive.

      const rule = new RRule(options);

      // Calculation strategy:
      // 1. If First Run: We want the first valid occurrence >= StartDate.
      //    Check if anchor itself is valid?
      //    rule.after(zonedAnchor, true); -> If anchor matches, returns anchor. Else next.
      //
      // 2. If Sequence (Last Terminal): We want FIRST occurrence > LastTerminal.
      //    rule.after(zonedAnchor, false);

      const nextLocal = rule.after(zonedAnchor, isFirstRun);

      if (!nextLocal) return null;

      return this.fromZonedTimeSafe(nextLocal, timezone);
    } catch (error) {
      this.logger.error(
        `FROM_COMPLETION RRule parse failed: ${rruleString}`,
        error,
      );
      return null;
    }
  }

  validateRRule(rruleString: string): boolean {
    try {
      RRule.parseString(rruleString);
      return true;
    } catch {
      return false;
    }
  }
}
