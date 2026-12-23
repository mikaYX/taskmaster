import { Test, TestingModule } from '@nestjs/testing';
import { addDays } from 'date-fns';
import { RRule } from 'rrule';
import { RecurrenceService, startNearRange } from './recurrence.service';

describe('RecurrenceService', () => {
  let service: RecurrenceService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RecurrenceService],
    }).compile();

    service = module.get<RecurrenceService>(RecurrenceService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getPreview', () => {
    it('should generate next 10 occurrences for daily rrule', () => {
      const startDate = new Date('2024-01-01T09:00:00Z');
      const rrule = 'FREQ=DAILY;INTERVAL=1';

      const results = service.getPreview(rrule, startDate, 'UTC', 5);

      expect(results.length).toBe(5);
      expect(results[0]).toEqual(startDate);
      expect(results[1]).toEqual(addDays(startDate, 1));
    });

    it('should handle count limit in rrule', () => {
      const startDate = new Date('2024-01-01T09:00:00Z');
      const rrule = 'FREQ=DAILY;COUNT=3';

      const results = service.getPreview(rrule, startDate, 'UTC', 10);

      expect(results.length).toBe(3);
    });
  });

  describe('startNearRange', () => {
    const rules = [
      'FREQ=DAILY',
      'FREQ=DAILY;INTERVAL=3',
      'FREQ=DAILY;INTERVAL=2;BYDAY=MO,TU',
      'FREQ=WEEKLY',
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,SU',
      'FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=TU,SU',
      'FREQ=MONTHLY',
      'FREQ=MONTHLY;INTERVAL=5',
      'FREQ=MONTHLY;BYMONTHDAY=31',
      'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1',
      'FREQ=MONTHLY;BYDAY=5FR',
      'FREQ=YEARLY',
      'FREQ=YEARLY;INTERVAL=2;BYMONTH=2;BYMONTHDAY=29',
      'FREQ=DAILY;COUNT=2000',
      'FREQ=WEEKLY;BYDAY=MO,TH;COUNT=400',
      'FREQ=DAILY;UNTIL=20260310T000000Z',
      'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
    ];
    // An ordinary day, the end of a month, a 29th of February.
    const starts = ['2019-03-14T08:30', '2020-01-31T00:00', '2020-02-29T23:00'];
    const ranges = [
      ['2019-01-01', '2019-12-31'],
      ['2026-01-29', '2026-05-02'],
      ['2028-02-28', '2029-03-02'],
    ];

    it.each(rules)('gives the same dates for %s', (text) => {
      const rule = RRule.parseString(text);
      const dates = (dtstart: Date, from: Date, to: Date) =>
        new RRule({ ...rule, dtstart }).between(from, to, true);

      for (const start of starts.map((date) => new Date(`${date}:00Z`)))
        for (const [from, to] of ranges.map((r) => r.map((d) => new Date(d))))
          expect(dates(startNearRange(rule, start, from), from, to)).toEqual(
            dates(start, from, to),
          );
    });

    it('no longer walks through the years a task has lived', () => {
      const from = new Date('2026-05-01T00:00:00Z');
      const start = startNearRange(
        RRule.parseString('FREQ=DAILY'),
        new Date('2016-01-01T08:00:00Z'),
        from,
      );
      expect(+from - +start).toBeLessThan(3 * 86_400_000);
    });
  });

  describe('a rule that gives no date', () => {
    const monday = new Date('2026-01-05T09:00:00Z');
    const tuesday = new Date('2026-01-06T09:00:00Z');
    const dates = (
      rrule: string,
      start = monday,
      [from, to] = ['2026-03-01', '2026-03-10'],
    ) =>
      service
        .getInstancesInRange(
          rrule,
          start,
          new Date(`${from}T00:00:00Z`),
          new Date(`${to}T00:00:00Z`),
          'UTC',
        )
        .map((date) => date.toISOString().slice(0, 10));

    // The library would look for one until the year 9999, or for ever.
    it.each([
      'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30',
      'FREQ=DAILY;INTERVAL=1;BYSETPOS=3;BYDAY=FR',
      'FREQ=DAILY;BYMONTH=13',
      'FREQ=DAILY;INTERVAL=-1',
      'FREQ=WEEKLY;INTERVAL=0.5',
      'FREQ=MONTHLY;INTERVAL=many',
    ])('answers at once for %s', (rrule) => {
      const start = performance.now();
      expect(dates(rrule)).toEqual([]);
      expect(
        service.getNextFromCompletion(rrule, monday, 'UTC', false),
      ).toBeNull();
      expect(service.getPreview(rrule, monday, 'UTC')).toEqual([]);
      expect(performance.now() - start).toBeLessThan(2000);
    });

    it('can depend on the first day', () => {
      const rrule = 'FREQ=DAILY;INTERVAL=7;BYDAY=MO';
      expect(dates(rrule, monday)).toEqual(['2026-03-02', '2026-03-09']);
      expect(dates(rrule, tuesday)).toEqual([]);
    });

    it('is not confused with a rare one', () => {
      const leapTuesday = 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=29;BYDAY=TU';
      expect(dates(leapTuesday, monday, ['2028-02-01', '2028-03-01'])).toEqual([
        '2028-02-29',
      ]);
      // Nothing in the 28 years after its start, but something later.
      const rule = 'FREQ=YEARLY;INTERVAL=12;BYMONTH=2;BYMONTHDAY=-1;BYDAY=TH';
      const start = new Date('2021-05-22T00:00:00Z');
      expect(dates(rule, start, ['2069-02-01', '2069-03-02'])).toEqual([
        '2069-02-28',
      ]);
    });
  });

  it('builds one date formatter per time zone, whatever the number of dates', () => {
    const build = jest.spyOn(Intl, 'DateTimeFormat');
    for (const rrule of ['FREQ=DAILY', 'FREQ=WEEKLY;BYDAY=MO']) {
      service.getInstancesInRange(
        rrule,
        new Date('2026-01-01T09:00:00Z'),
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-12-31T00:00:00Z'),
        'Pacific/Chatham',
      );
    }
    expect(build.mock.calls.length).toBeLessThanOrEqual(1);
    build.mockRestore();
  });

  it('keeps the wall clock time across a change of clocks', () => {
    const dates = service.getInstancesInRange(
      'FREQ=DAILY',
      new Date('2026-03-27T08:00:00Z'),
      new Date('2026-03-27T00:00:00Z'),
      new Date('2026-03-30T23:00:00Z'),
      'Europe/Paris',
    );
    expect(dates.map((date) => date.toISOString())).toEqual([
      '2026-03-27T08:00:00.000Z',
      '2026-03-28T08:00:00.000Z',
      '2026-03-29T07:00:00.000Z',
      '2026-03-30T07:00:00.000Z',
    ]);
  });

  describe('getInstancesInRange', () => {
    it('should generate instances strictly within range', () => {
      const startDate = new Date('2024-01-01T09:00:00Z'); // Mon Jan 1
      const rrule = 'FREQ=WEEKLY;BYDAY=MO'; // Every Monday

      // Query range: Jan 10 (Wed) to Jan 25 (Thu)
      // Weeks:
      // Jan 1 (Mon) - start
      // Jan 8 (Mon) - before range
      // Jan 15 (Mon) - in range
      // Jan 22 (Mon) - in range
      // Jan 29 (Mon) - after range

      const rangeStart = new Date('2024-01-10T00:00:00Z');
      const rangeEnd = new Date('2024-01-25T00:00:00Z');

      const results = service.getInstancesInRange(
        rrule,
        startDate,
        rangeStart,
        rangeEnd,
        'UTC',
      );

      expect(results.length).toBe(2);
      expect(results[0]).toEqual(new Date('2024-01-15T09:00:00Z'));
      expect(results[1]).toEqual(new Date('2024-01-22T09:00:00Z'));
    });
  });
});
