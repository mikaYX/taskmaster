import { formatInTimeZone } from 'date-fns-tz';
import {
  dayBounds,
  InstanceService,
  occurrenceDay,
  type PlanningRules,
} from './instance.service';
import { RecurrenceService } from './recurrence.service';

const service = new InstanceService(new RecurrenceService());
type Input = Parameters<InstanceService['computeInstances']>[0];

const task = (over: Record<string, unknown> = {}) =>
  ({
    id: 1,
    startDate: new Date('2026-01-05'),
    endDate: null,
    activeUntil: null,
    skipWeekends: true,
    skipHolidays: true,
    timezone: 'Europe/Paris',
    rrule: 'FREQ=DAILY',
    recurrenceMode: 'ON_SCHEDULE',
    useGlobalWindowDefaults: true,
    overrides: [],
    ...over,
  }) as unknown as Input;

const run = (
  input: Input,
  from: string,
  to: string,
  rules: PlanningRules = {},
  country = 'FR',
) => [
  ...service.computeInstances(
    input,
    dayBounds(from, input.timezone).start,
    dayBounds(to, input.timezone).end,
    country,
    undefined,
    undefined,
    rules,
  ),
];
const days = (...args: Parameters<typeof run>) =>
  run(...args).map((i) => occurrenceDay(i, args[0]));
const deadline = (i: { periodEnd?: Date }, tz = 'Europe/Paris') =>
  formatInTimeZone(i.periodEnd!, tz, 'yyyy-MM-dd HH:mm');

const closed = (
  start: string,
  end: string,
  announcedAt = '2026-12-01T00:00:00Z',
): PlanningRules => ({
  closureOn: (day) =>
    day >= start && day <= end
      ? { announcedAt: new Date(announcedAt) }
      : undefined,
});
const CHRISTMAS = closed('2026-12-24', '2027-01-01');

describe('calendar days', () => {
  it('works on Mondays and rests on Saturdays, in summer too', () => {
    // 2026-07-04 is a Saturday. The task was created in winter.
    expect(days(task(), '2026-07-02', '2026-07-07')).toEqual([
      '2026-07-02',
      '2026-07-03',
      '2026-07-06',
      '2026-07-07',
    ]);
  });

  it('only rests on public holidays', () => {
    const input = task({ timezone: 'America/New_York' });
    // St. Patrick's Day and Tax Day are ordinary days; Thanksgiving is not.
    expect(days(input, '2026-03-17', '2026-03-17', {}, 'US')).toHaveLength(1);
    expect(days(input, '2026-04-15', '2026-04-15', {}, 'US')).toHaveLength(1);
    expect(days(input, '2026-11-26', '2026-11-26', {}, 'US')).toEqual([]);
    expect(days(task(), '2026-12-25', '2026-12-25')).toEqual([]);
  });

  it('finds an occurrence by the day it was moved to', () => {
    const monthly = task({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1' });
    expect(days(monthly, '2026-02-02', '2026-02-02')).toEqual(['2026-02-02']);
    expect(days(monthly, '2026-02-03', '2026-02-03')).toEqual([]);
  });

  it('keeps a monthly task of the 31st that falls on a Sunday', () => {
    const [moved, ...rest] = run(
      task({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=31' }),
      '2026-05-25',
      '2026-06-10',
    );
    expect(rest).toEqual([]);
    expect(occurrenceDay(moved, task())).toBe('2026-06-01');
    expect(deadline(moved)).toBe('2026-06-01 18:00');
  });

  it('never gives two occurrences of a task the same day', () => {
    const weekend = task({ rrule: 'FREQ=WEEKLY;BYDAY=SA,SU,MO' });
    expect(days(weekend, '2026-02-07', '2026-02-10')).toEqual(['2026-02-09']);
  });

  it('gives a real deadline to an occurrence moved from outside the range', () => {
    const input = task({
      overrides: [
        {
          originalDate: new Date('2026-03-10'),
          action: 'MOVE',
          targetDate: new Date('2026-02-11'),
        },
      ],
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=10;COUNT=6',
      startDate: new Date('2026-03-01'),
    });
    const [moved] = run(input, '2026-02-01', '2026-02-20');
    expect(occurrenceDay(moved, input)).toBe('2026-02-11');
    expect(+moved.periodEnd!).toBeGreaterThan(+moved.periodStart!);
  });

  it('skips by hand the right day in the Americas', () => {
    const input = task({
      timezone: 'America/New_York',
      overrides: [{ originalDate: new Date('2026-02-04'), action: 'SKIP' }],
    });
    expect(days(input, '2026-02-03', '2026-02-05', {}, 'US')).toEqual([
      '2026-02-03',
      '2026-02-05',
    ]);
  });
});

describe('closures', () => {
  it('skips a daily task', () => {
    expect(days(task(), '2026-12-22', '2027-01-05', CHRISTMAS)).toEqual([
      '2026-12-22',
      '2026-12-23',
      '2027-01-04',
      '2027-01-05',
    ]);
  });

  it('postpones a monthly task to the reopening, with as many days to do it', () => {
    const monthly = task({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=28' });
    const [moved] = run(monthly, '2026-12-20', '2027-01-20', CHRISTMAS);
    expect(occurrenceDay(moved, monthly)).toBe('2027-01-04');
    expect(deadline(moved)).toBe('2027-01-07 18:00');
    // The same one, asked by its day: this is how it gets validated.
    expect(days(monthly, '2027-01-04', '2027-01-04', CHRISTMAS)).toEqual([
      '2027-01-04',
    ]);
  });

  it('merges a postponed weekly task with the next one', () => {
    const weekly = task({ rrule: 'FREQ=WEEKLY;BYDAY=MO' });
    expect(days(weekly, '2026-12-21', '2027-01-11', CHRISTMAS)).toEqual([
      '2026-12-21',
      '2027-01-04',
      '2027-01-11',
    ]);
  });

  it('asks for a task under way to be done before the closure', () => {
    const weekly = task({ rrule: 'FREQ=WEEKLY;BYDAY=MO' });
    const [first] = run(weekly, '2026-12-21', '2026-12-21', CHRISTMAS);
    expect(deadline(first)).toBe('2026-12-23 18:00');
  });

  it('does not make a task late when the closure is announced too late', () => {
    const weekly = task({ rrule: 'FREQ=WEEKLY;BYDAY=MO' });
    // Wednesday evening, for Thursday: Wednesday 18:00 is already over.
    const snow = closed('2026-12-24', '2026-12-28', '2026-12-23T19:00:00Z');
    const [first] = run(weekly, '2026-12-21', '2026-12-21', snow);
    expect(deadline(first)).toBe('2026-12-29 18:00');
  });

  it('does not postpone past the end of the task', () => {
    const ending = task({
      rrule: 'FREQ=MONTHLY;BYMONTHDAY=28',
      activeUntil: new Date('2026-12-31'),
    });
    expect(days(ending, '2026-12-20', '2027-01-20', CHRISTMAS)).toEqual([]);
  });

  it('moves a due offset ending in a closure to the reopening', () => {
    const [last] = run(
      task({ dueOffset: 48 * 60 }),
      '2026-12-23',
      '2026-12-23',
      CHRISTMAS,
    );
    expect(deadline(last).slice(0, 10)).toBe('2027-01-02');
  });

  it('postpones a task that restarts from its completion', () => {
    const input = task({
      recurrenceMode: 'FROM_COMPLETION',
      skipWeekends: false,
    });
    const [next] = [
      ...service.computeInstances(
        input,
        new Date('2026-12-01'),
        new Date('2027-01-31'),
        'FR',
        {
          lastTerminalDate: new Date('2026-12-23T10:00:00Z'),
          hasRunningInstance: false,
        },
        undefined,
        CHRISTMAS,
      ),
    ];
    expect(occurrenceDay(next, input)).toBe('2027-01-02');
  });

  it.each([
    ['the days off it skips', {}, '2026-06-15'],
    ['no day off when it skips none', { skipWeekends: false }, '2026-06-13'],
  ])(
    'restarts a task from its completion after %s',
    (_name, options, expected) => {
      // Done on a Friday: the next day is a Saturday.
      const input = task({ recurrenceMode: 'FROM_COMPLETION', ...options });
      const next = (since?: Date) => [
        ...service.computeInstances(
          input,
          new Date('2026-06-01'),
          new Date('2026-06-30'),
          'FR',
          {
            lastTerminalDate: new Date('2026-06-12T10:00:00Z'),
            hasRunningInstance: false,
          },
          undefined,
          { since },
        ),
      ];
      expect(occurrenceDay(next()[0], input)).toBe(expected);
      // The history keeps the day it had.
      expect(
        occurrenceDay(next(new Date('2026-06-20T00:00:00Z'))[0], input),
      ).toBe('2026-06-13');
    },
  );

  it('stops on an endless closure', () => {
    const weekly = task({ rrule: 'FREQ=WEEKLY;BYDAY=MO' });
    const forever: PlanningRules = {
      closureOn: () => ({ announcedAt: new Date('2026-01-01') }),
    };
    expect(() =>
      run(weekly, '2026-02-01', '2026-02-28', forever),
    ).not.toThrow();
  });
});

describe('history', () => {
  const since = new Date('2026-07-08T09:00:00Z');

  it('keeps the days of the past as they were, whatever they were', () => {
    // The day the server read, wrong or not: only the server time zone decides it.
    const before = days(task(), '2026-07-02', '2026-07-07', { since });
    const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
    const serverIsBehind = new Date('2026-07-05T23:00:00Z').getDay() === 0;
    expect(before.some((d) => weekday(d) === 1)).toBe(!serverIsBehind);
  });

  it('uses the right days from then on', () => {
    expect(days(task(), '2026-07-10', '2026-07-14', { since })).toEqual([
      '2026-07-10',
      '2026-07-13',
    ]);
  });

  it('still applies a closure to the deadline of a task begun before', () => {
    const monthly = task({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1' });
    const [open] = run(monthly, '2026-12-01', '2026-12-01', {
      ...CHRISTMAS,
      since: new Date('2026-12-22T09:00:00Z'),
    });
    expect(deadline(open)).toBe('2026-12-23 18:00');
  });
});
