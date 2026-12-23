import { formatInTimeZone } from 'date-fns-tz';
import { InstanceService } from './instance.service';
import { RecurrenceService } from './recurrence.service';

/**
 * Occurrences that were right before the closures were added. They must never move:
 * a different day here means a different status row, so a task done twice or missed.
 */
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

const list = (input: Input, from: string, to: string) =>
  [...service.computeInstances(input, new Date(from), new Date(to), 'FR')].map(
    (i) => {
      const day = (d: Date, f: string) =>
        formatInTimeZone(d, input.timezone, f);
      return `${day(i.originalDate, 'yyyy-MM-dd')} > ${day(i.date, 'yyyy-MM-dd')} | ${day(i.periodStart!, 'MM-dd HH:mm')} - ${day(i.periodEnd!, 'MM-dd HH:mm')}`;
    },
  );

describe('occurrences that must not move', () => {
  it('daily, in winter, around a weekend', () => {
    expect(list(task(), '2026-02-05T00:00:00Z', '2026-02-10T12:00:00Z'))
      .toMatchInlineSnapshot(`
      [
        "2026-02-05 > 2026-02-05 | 02-05 08:00 - 02-05 18:00",
        "2026-02-06 > 2026-02-06 | 02-06 08:00 - 02-06 18:00",
        "2026-02-09 > 2026-02-09 | 02-09 08:00 - 02-09 18:00",
        "2026-02-10 > 2026-02-10 | 02-10 08:00 - 02-10 18:00",
      ]
    `);
  });

  it('daily, around Christmas', () => {
    expect(list(task(), '2026-12-23T00:00:00Z', '2026-12-29T12:00:00Z'))
      .toMatchInlineSnapshot(`
      [
        "2026-12-23 > 2026-12-23 | 12-23 08:00 - 12-23 18:00",
        "2026-12-24 > 2026-12-24 | 12-24 08:00 - 12-24 18:00",
        "2026-12-28 > 2026-12-28 | 12-28 08:00 - 12-28 18:00",
        "2026-12-29 > 2026-12-29 | 12-29 08:00 - 12-29 18:00",
      ]
    `);
  });

  it('daily, every day of the week', () => {
    expect(
      list(
        task({ skipWeekends: false, skipHolidays: false }),
        '2026-02-06T00:00:00Z',
        '2026-02-09T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-02-06 > 2026-02-06 | 02-06 08:00 - 02-06 18:00",
        "2026-02-07 > 2026-02-07 | 02-07 08:00 - 02-07 18:00",
        "2026-02-08 > 2026-02-08 | 02-08 08:00 - 02-08 18:00",
        "2026-02-09 > 2026-02-09 | 02-09 08:00 - 02-09 18:00",
      ]
    `);
  });

  it('weekly', () => {
    expect(
      list(
        task({ rrule: 'FREQ=WEEKLY;BYDAY=MO' }),
        '2026-02-01T00:00:00Z',
        '2026-02-20T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-02-02 > 2026-02-02 | 02-02 08:00 - 02-06 18:00",
        "2026-02-09 > 2026-02-09 | 02-09 08:00 - 02-13 18:00",
        "2026-02-16 > 2026-02-16 | 02-16 08:00 - 02-20 18:00",
      ]
    `);
  });

  it('monthly, moved off a weekend', () => {
    expect(
      list(
        task({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=1' }),
        '2026-01-30T00:00:00Z',
        '2026-03-20T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-02-01 > 2026-02-02 | 02-02 08:00 - 02-27 18:00",
        "2026-03-01 > 2026-03-02 | 03-02 08:00 - 03-31 18:00",
      ]
    `);
  });

  it('yearly, with an end date', () => {
    expect(
      list(
        task({
          rrule: 'FREQ=YEARLY',
          startDate: new Date('2026-02-02'),
          endDate: new Date('2026-02-27'),
        }),
        '2026-01-15T00:00:00Z',
        '2026-03-20T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-02-02 > 2026-02-02 | 02-02 08:00 - 02-27 18:00",
      ]
    `);
  });

  // "If the window ends at 18:00 with 120 minutes, the task is late from 20:00": the help of
  // the form. It was counted from midnight UTC, which gave a deadline before the opening.
  it('grace period, after the end of the window', () => {
    expect(
      list(
        task({ dueOffset: 120 }),
        '2026-02-05T00:00:00Z',
        '2026-02-06T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-02-05 > 2026-02-05 | 02-05 08:00 - 02-05 20:00",
        "2026-02-06 > 2026-02-06 | 02-06 08:00 - 02-06 20:00",
      ]
    `);
  });

  it('yearly, from November to January', () => {
    expect(
      list(
        task({
          rrule: 'FREQ=YEARLY',
          startDate: new Date('2025-11-03'),
          endDate: new Date('2026-01-30'),
        }),
        '2025-10-01T00:00:00Z',
        '2026-12-31T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2025-11-03 > 2025-11-03 | 11-03 08:00 - 01-30 18:00",
        "2026-11-03 > 2026-11-03 | 11-03 08:00 - 01-29 18:00",
      ]
    `);
  });

  it('night window', () => {
    expect(
      list(
        task({
          useGlobalWindowDefaults: false,
          windowStartTime: '22:00',
          windowEndTime: '07:00',
        }),
        '2026-02-05T00:00:00Z',
        '2026-02-06T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-02-05 > 2026-02-05 | 02-05 22:00 - 02-06 07:00",
        "2026-02-06 > 2026-02-06 | 02-06 22:00 - 02-07 07:00",
      ]
    `);
  });

  it('skipped and moved by hand', () => {
    expect(
      list(
        task({
          overrides: [
            { originalDate: new Date('2026-02-04'), action: 'SKIP' },
            {
              originalDate: new Date('2026-02-05'),
              action: 'MOVE',
              targetDate: new Date('2026-02-07'),
            },
          ],
        }),
        '2026-02-03T00:00:00Z',
        '2026-02-09T12:00:00Z',
      ),
    ).toMatchInlineSnapshot(`
      [
        "2026-02-03 > 2026-02-03 | 02-03 08:00 - 02-03 18:00",
        "2026-02-05 > 2026-02-07 | 02-07 08:00 - 02-07 18:00",
        "2026-02-06 > 2026-02-06 | 02-06 08:00 - 02-06 18:00",
        "2026-02-09 > 2026-02-09 | 02-09 08:00 - 02-09 18:00",
      ]
    `);
  });
});
