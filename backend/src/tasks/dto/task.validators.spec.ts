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

  it.each(['', 'every day', 'FREQ=SOMETIMES'])('refuses "%s"', (rrule) => {
    expect(accepts(rrule)).toBe(false);
  });
});
