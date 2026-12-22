import { InstanceService, occurrenceDay } from '../tasks/instance.service';
import { RecurrenceService } from '../tasks/recurrence.service';
import { AuditScheduler } from './audit.scheduler';

/** The audit reads 90 days back: an update of the rules must not rewrite them. */
describe('AuditScheduler and the history', () => {
  const NOW = new Date('2026-07-08T09:00:00Z');
  const task = {
    id: 1,
    siteId: 1,
    startDate: new Date('2026-01-05'),
    skipWeekends: true,
    skipHolidays: true,
    skipClosures: true,
    timezone: 'Europe/Paris',
    rrule: 'FREQ=DAILY',
    recurrenceMode: 'ON_SCHEDULE',
    overrides: [],
  };
  const service = new InstanceService(new RecurrenceService());

  async function audit(
    since: Date | null,
    statusDays: string[],
    closures = [],
  ) {
    const created: string[] = [];
    const client = {
      $transaction: jest.fn((run) => run(client)),
      $executeRaw: jest.fn(),
      notification: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      task: { findMany: jest.fn().mockResolvedValue([task]) },
      site: { findMany: jest.fn().mockResolvedValue([]) },
      closure: { findMany: jest.fn().mockResolvedValue(closures) },
      config: {
        findUnique: jest
          .fn()
          .mockResolvedValue(since && { value: since.toISOString() }),
      },
      status: {
        findMany: jest.fn().mockResolvedValue(
          statusDays.map((day) => ({
            taskId: 1,
            instanceDate: new Date(day),
            status: 'MISSING',
          })),
        ),
        create: jest.fn(({ data }) => {
          created.push(data.instanceDate.toISOString());
          return Promise.resolve({});
        }),
      },
    };
    const dispatch = jest.fn().mockResolvedValue(undefined);
    await new AuditScheduler(
      { client } as never,
      service,
      {} as never,
      { getRawValue: jest.fn().mockResolvedValue(undefined) } as never,
      { dispatchTaskNotifications: dispatch } as never,
      { register: jest.fn() } as never,
    ).work();
    return { created, dispatch };
  }

  beforeAll(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(NOW);
  });
  afterAll(() => jest.useRealTimers());

  /** What the former version had stored: its own days, under their UTC day. */
  const formerRows = () =>
    [
      ...service.computeInstances(
        task as never,
        new Date('2026-04-01'),
        NOW,
        'FR',
        undefined,
        undefined,
        { since: NOW },
      ),
    ]
      .filter((i) => i.periodEnd! < NOW)
      .map((i) => i.date.toISOString().slice(0, 10));

  it('marks nothing as missed in the days before the update', async () => {
    const { created } = await audit(NOW, formerRows());
    expect(created).toEqual([]);
  });

  it('stores a missed task under its own day', async () => {
    const { created } = await audit(new Date('2026-07-06T00:00:00Z'), [
      ...formerRows().filter((day) => day < '2026-07-05'),
    ]);
    // Monday the 6th and Tuesday the 7th; never Sunday the 5th.
    expect(created).toEqual([
      '2026-07-06T00:00:00.000Z',
      '2026-07-07T00:00:00.000Z',
    ]);
  });

  it('never marks a closed day as missed', async () => {
    const closed = {
      startDate: new Date('2026-07-06'),
      endDate: new Date('2026-07-07'),
      siteId: 1,
      groupId: null,
      announcedAt: new Date('2026-07-01'),
    };
    const { created, dispatch } = await audit(
      new Date('2026-07-06T00:00:00Z'),
      formerRows().filter((day) => day < '2026-07-05'),
      [closed] as never,
    );
    expect(created).toEqual([]);
    expect(dispatch).not.toHaveBeenCalled();
    expect(
      occurrenceDay({ date: new Date('2026-07-05T23:00:00Z') }, task),
    ).toBe('2026-07-06');
  });
});
