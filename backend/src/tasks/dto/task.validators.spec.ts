import { IsRRuleConstraint } from './task.validators';

describe('IsRRule', () => {
  const accepts = (rrule: string) =>
    new IsRRuleConstraint().validate(rrule, {} as never);

  it.each([
    'FREQ=DAILY',
    'FREQ=DAILY;INTERVAL=3',
    'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR',
    'FREQ=MONTHLY;BYMONTHDAY=-1',
    'FREQ=MONTHLY;BYDAY=2MO',
    'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=2',
    'FREQ=DAILY;BYHOUR=9;BYMINUTE=30;BYSECOND=0',
    'FREQ=DAILY;BYHOUR=9,14',
    'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29',
    'FREQ=DAILY;INTERVAL=7;BYDAY=MO',
    'FREQ=DAILY;UNTIL=20200101T000000Z',
  ])('accepts %s', (rrule) => {
    expect(accepts(rrule)).toBe(true);
  });

  it.each([
    'FREQ=HOURLY',
    'FREQ=MINUTELY',
    'FREQ=SECONDLY',
    `FREQ=DAILY;BYHOUR=9,10;BYMINUTE=${Array.from({ length: 60 }, (_, i) => i).join()}`,
  ])('refuses %s: followed per day, it would only be computed', (rrule) => {
    expect(accepts(rrule)).toBe(false);
  });

  it.each([
    'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30',
    'FREQ=DAILY;BYSETPOS=3;BYDAY=FR',
    'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=15;BYSETPOS=3',
    'FREQ=DAILY;INTERVAL=0',
    'FREQ=DAILY;INTERVAL=-1',
    'FREQ=DAILY;INTERVAL=0.5',
    'FREQ=DAILY;INTERVAL=many',
  ])('refuses %s: it gives no date', (rrule) => {
    expect(accepts(rrule)).toBe(false);
  });

  it.each(['', 'every day', 'FREQ=SOMETIMES'])('refuses "%s"', (rrule) => {
    expect(accepts(rrule)).toBe(false);
  });
});
