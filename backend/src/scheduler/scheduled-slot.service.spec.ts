import { memorySlots } from './__mocks__/scheduled-slots';
import { previousCronSlot, previousSlot } from './scheduled-slot.service';

const at = (day: number, hours = 0, minutes = 0, seconds = 0) =>
  new Date(2026, 10, day, hours, minutes, seconds);
const always = () => true;

describe('previousSlot', () => {
  it.each([
    ['later the same day', at(10, 14, 5), at(10, 2, 30)],
    ['at that very minute', at(10, 2, 30, 4), at(10, 2, 30)],
    ['before it, the day before', at(10, 2, 29, 59), at(9, 2, 30)],
  ])('finds the last one %s', (_case, now, expected) => {
    expect(previousSlot(now, '02:30', always)).toEqual(expected);
  });

  it('goes back to the right day of the week', () => {
    const monday = (day: Date) => day.getDay() === 1;
    expect(previousSlot(at(12, 9), '02:30', monday)).toEqual(at(9, 2, 30));
    expect(previousSlot(at(9, 1), '02:30', monday)).toEqual(at(2, 2, 30));
  });

  it('answers nothing when no day matches', () => {
    expect(previousSlot(at(12), '02:30', () => false)).toBeNull();
  });
});

describe('previousCronSlot', () => {
  it('includes the very moment asked for', () => {
    expect(previousCronSlot(at(10, 3), '0 3 * * *')).toEqual(at(10, 3));
    expect(previousCronSlot(at(10, 2, 59), '0 3 * * *')).toEqual(at(9, 3));
  });

  it('answers nothing for an invalid expression', () => {
    expect(previousCronSlot(at(10), 'every day')).toBeNull();
  });
});

describe('ScheduledSlotService', () => {
  /** What a job running every minute does for a daily schedule at 02:30. */
  const daily = (slots: ReturnType<typeof memorySlots>, now: Date) =>
    slots.claim('job', 'daily 02:30', previousSlot(now, '02:30', always)!, now);

  it('runs once at the time asked for', async () => {
    const slots = memorySlots();
    expect(await daily(slots, at(10, 2, 29))).toBe(false);
    expect(await daily(slots, at(10, 2, 30))).toBe(true);
    expect(await daily(slots, at(10, 2, 30, 40))).toBe(false);
    expect(await daily(slots, at(10, 2, 31))).toBe(false);
    expect(await daily(slots, at(11, 2, 30))).toBe(true);
  });

  it('runs what was missed while the server was stopped, once', async () => {
    const rows = new Map<string, string>();
    expect(await daily(memorySlots(rows), at(10, 2, 30))).toBe(true);

    // Stopped from the 10th to the 13th.
    const restarted = memorySlots(rows);
    expect(await daily(restarted, at(13, 8, 12))).toBe(true);
    expect(await daily(restarted, at(13, 8, 13))).toBe(false);
    expect(await daily(restarted, at(14, 2, 30))).toBe(true);
  });

  it('catches nothing up on the first start', async () => {
    expect(await daily(memorySlots(), at(10, 14))).toBe(false);
  });

  it('catches nothing up when the schedule has just been changed', async () => {
    const slots = memorySlots();
    await daily(slots, at(10, 2, 30));
    const now = at(10, 14);
    expect(await slots.claim('job', 'daily 09:00', at(10, 9), now)).toBe(false);
    expect(
      await slots.claim('job', 'daily 09:00', at(11, 9), at(11, 9, 0, 5)),
    ).toBe(true);
  });

  it('catches nothing up once turned on again', async () => {
    const slots = memorySlots();
    await daily(slots, at(10, 2, 30));
    await slots.forget('job');
    expect(await daily(slots, at(13, 8))).toBe(false);
    expect(await daily(slots, at(14, 2, 30))).toBe(true);
  });

  it('starts again from an unreadable row', async () => {
    const slots = memorySlots(new Map([['scheduler.last_slot.job', '{']]));
    expect(await daily(slots, at(10, 14))).toBe(false);
    expect(await daily(slots, at(11, 2, 30))).toBe(true);
  });
});
