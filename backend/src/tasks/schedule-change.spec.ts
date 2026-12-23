import { changesSchedule } from './schedule-change';

describe('changesSchedule', () => {
  const task = {
    rrule: 'DTSTART:20261026T230000Z\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE',
    startDate: new Date('2026-10-27T00:00:00Z'),
    timezone: 'Europe/Paris',
  };

  it.each([
    ['written in another order', 'FREQ=WEEKLY;BYDAY=WE,MO'],
    [
      'with another DTSTART',
      'DTSTART:20261027T000000Z\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE',
    ],
  ])('is false for the same rule %s', (_case, rrule) => {
    expect(changesSchedule(task, { rrule, name: 'Renamed' })).toBe(false);
  });

  it('is true for other days, or another start date', () => {
    expect(changesSchedule(task, { rrule: 'FREQ=WEEKLY;BYDAY=MO' })).toBe(true);
    expect(changesSchedule(task, { startDate: '2026-10-28' })).toBe(true);
  });
});
