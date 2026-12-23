import { format } from 'date-fns';
import { ReminderNotificationJob } from './reminder-notification.job';

const MINUTE = 60_000;
// 16:50 UTC: the current run covers offsets ending at the 16:45 tick.
const NOW = new Date('2026-11-05T16:50:00.000Z');
const TICK = new Date('2026-11-05T16:45:00.000Z').getTime();

describe('ReminderNotificationJob', () => {
  const client = {
    status: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    taskNotification: { findMany: jest.fn() },
    closure: { findMany: () => Promise.resolve([]) },
    config: { findUnique: () => Promise.resolve(null) },
    site: { findMany: jest.fn() },
    notification: { create: jest.fn(), delete: jest.fn(), findMany: jest.fn() },
  };
  const settings = { getRawValue: jest.fn() };
  const notifications = { dispatchTaskNotifications: jest.fn() };
  const instances = { computeInstances: jest.fn() };
  const job = new ReminderNotificationJob(
    { client } as never,
    settings as never,
    notifications as never,
    instances as never,
    { register: jest.fn() } as never,
  );

  const row = (id: number, taskId: number, offset = 60, task = {}) => ({
    id,
    taskId,
    reminderOffsetMinutes: offset,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    task: { id: taskId, siteId: null, rrule: 'FREQ=DAILY', ...task },
  });
  const occurrence = (deadline: number, date = new Date(deadline)) => ({
    date,
    periodEnd: new Date(deadline),
  });

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
    settings.getRawValue.mockResolvedValue(undefined);
    notifications.dispatchTaskNotifications.mockResolvedValue(undefined);
    client.status.findMany.mockResolvedValue([]);
    client.taskNotification.findMany.mockResolvedValue([]);
    client.site.findMany.mockResolvedValue([]);
    // Reservation rows: the unique key rejects a second claim of the same reminder.
    const claimed = new Set<string>();
    client.notification.create.mockImplementation(
      async ({
        data,
      }: {
        data: { taskId: number; kind: string; sentAt: Date };
      }) => {
        const key = `${data.taskId}|${data.kind}|${data.sentAt.getTime()}`;
        if (claimed.has(key))
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        claimed.add(key);
      },
    );
    client.notification.delete.mockImplementation(
      async ({
        where: { taskId_kind_sentAt: key },
      }: {
        where: {
          taskId_kind_sentAt: { taskId: number; kind: string; sentAt: Date };
        };
      }) => {
        claimed.delete(`${key.taskId}|${key.kind}|${key.sentAt.getTime()}`);
      },
    );
    client.notification.findMany.mockImplementation(
      async ({ where }: { where: { kind: { in: string[] } } }) =>
        [...claimed]
          .map((key) => ({ kind: key.split('|')[1] }))
          .filter(({ kind }) => where.kind.in.includes(kind)),
    );
    instances.computeInstances.mockReturnValue([]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('only loads rows asking for a reminder on an enabled channel and a live task', async () => {
    await job.execute();

    expect(client.taskNotification.findMany.mock.calls[0][0].where).toEqual({
      notifyOnReminder: true,
      channel: { enabled: true },
      task: { deletedAt: null },
    });
    expect(instances.computeInstances).not.toHaveBeenCalled();
  });

  it('targets the one notification row whose delay matches the deadline', async () => {
    const deadline = TICK + 60 * MINUTE;
    client.taskNotification.findMany.mockResolvedValue([
      row(10, 1, 60),
      row(11, 1, 180),
    ]);
    instances.computeInstances.mockReturnValue([occurrence(deadline)]);
    // The one asked three hours before left two hours ago.
    const day = format(new Date(deadline), 'yyyy-MM-dd');
    await client.notification.create({
      data: {
        taskId: 1,
        kind: `reminder:11:${day}`,
        sentAt: new Date(deadline),
      },
    });

    await job.execute();

    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);
    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledWith(
      1,
      'REMINDER',
      {
        awaitDelivery: true,
        notificationId: 10,
        instanceDate: format(new Date(deadline), 'yyyy-MM-dd'),
        deadline: new Date(deadline),
      },
    );
  });

  it('never sends the same deadline from two runs', async () => {
    client.taskNotification.findMany.mockResolvedValue([row(10, 1, 60)]);
    // The upper bound of this run is excluded from the next one.
    instances.computeInstances.mockReturnValue([
      occurrence(TICK + 60 * MINUTE),
    ]);
    await job.execute();
    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);

    notifications.dispatchTaskNotifications.mockClear();
    jest.setSystemTime(new Date(NOW.getTime() + 15 * MINUTE));
    await job.execute();
    expect(notifications.dispatchTaskNotifications).not.toHaveBeenCalled();
  });

  it('leaves no gap between two runs', async () => {
    client.taskNotification.findMany.mockResolvedValue([row(10, 1, 60)]);
    instances.computeInstances.mockReturnValue([
      occurrence(TICK + 60 * MINUTE + 1),
    ]);

    await job.execute();
    expect(notifications.dispatchTaskNotifications).not.toHaveBeenCalled();

    jest.setSystemTime(new Date(NOW.getTime() + 15 * MINUTE));
    await job.execute();
    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);
  });

  it('reminds an occurrence that started long before its deadline', async () => {
    client.taskNotification.findMany.mockResolvedValue([row(10, 1, 60)]);
    const monthStart = new Date('2026-11-01T08:00:00.000Z');
    instances.computeInstances.mockReturnValue([
      occurrence(TICK + 60 * MINUTE, monthStart),
    ]);

    await job.execute();

    const [, rangeStart] = instances.computeInstances.mock.calls[0];
    expect(rangeStart.getTime()).toBeLessThan(monthStart.getTime());
    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);
  });

  it('skips closed occurrences but not running ones', async () => {
    const date = new Date(TICK + 60 * MINUTE);
    client.taskNotification.findMany.mockResolvedValue([
      row(10, 1, 60),
      row(20, 2, 60),
    ]);
    instances.computeInstances.mockReturnValue([occurrence(date.getTime())]);
    client.status.findMany.mockResolvedValue([
      { taskId: 2, instanceDate: date },
    ]);

    await job.execute();

    expect(client.status.findMany.mock.calls[0][0].where.status).toEqual({
      not: 'RUNNING',
    });
    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);
    expect(notifications.dispatchTaskNotifications.mock.calls[0][0]).toBe(1);
  });

  it('does not remind a deadline outside the window', async () => {
    client.taskNotification.findMany.mockResolvedValue([row(10, 1, 60)]);
    instances.computeInstances.mockReturnValue([
      occurrence(TICK + 5 * 60 * MINUTE),
    ]);

    await job.execute();

    expect(notifications.dispatchTaskNotifications).not.toHaveBeenCalled();
  });

  it('gives a from-completion task its context when the feature is on', async () => {
    settings.getRawValue.mockImplementation((key: string) =>
      Promise.resolve(key === 'FROM_COMPLETION_ENABLED' ? true : undefined),
    );
    client.status.findFirst.mockResolvedValue(null);
    client.status.count.mockResolvedValue(0);
    client.taskNotification.findMany.mockResolvedValue([
      row(10, 1, 60, { recurrenceMode: 'FROM_COMPLETION' }),
    ]);

    await job.execute();

    expect(instances.computeInstances.mock.calls[0][4]).toEqual({
      lastTerminalDate: null,
      hasRunningInstance: false,
    });
  });

  it('does not resend a reminder when two runs cover the same window', async () => {
    client.taskNotification.findMany.mockResolvedValue([row(10, 1, 60)]);
    instances.computeInstances.mockReturnValue([
      occurrence(TICK + 60 * MINUTE),
    ]);

    await job.execute();
    await job.execute(); // same clock: same window, e.g. after a lock expiry

    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);
  });

  it('frees the reservation when delivery fails so a later run can retry', async () => {
    client.taskNotification.findMany.mockResolvedValue([row(10, 1, 60)]);
    instances.computeInstances.mockReturnValue([
      occurrence(TICK + 60 * MINUTE),
    ]);
    notifications.dispatchTaskNotifications.mockRejectedValueOnce(
      new Error('smtp down'),
    );

    await job.execute();

    expect(client.notification.delete).toHaveBeenCalledTimes(1);

    // The next run sends it, and the one after leaves it alone.
    notifications.dispatchTaskNotifications.mockClear();
    jest.setSystemTime(NOW.getTime() + 15 * MINUTE);
    await job.execute();
    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);
    jest.setSystemTime(NOW.getTime() + 30 * MINUTE);
    await job.execute();
    expect(notifications.dispatchTaskNotifications).toHaveBeenCalledTimes(1);
  });

  describe('that should have left while the server was stopped', () => {
    const lateBy = (minutes: number) => TICK + (60 - minutes) * MINUTE;
    const remind = async (deadline: number, given: object = {}) => {
      client.taskNotification.findMany.mockResolvedValue([
        { ...row(10, 1, 60), ...given },
      ]);
      instances.computeInstances.mockReturnValue([occurrence(deadline)]);
      await job.execute();
      return notifications.dispatchTaskNotifications.mock.calls.length;
    };

    it('leaves as soon as it can', async () => {
      expect(await remind(lateBy(40))).toBe(1);
    });

    it('is dropped once the deadline is over', async () => {
      expect(await remind(lateBy(56))).toBe(0);
      expect(await remind(lateBy(300))).toBe(0);
    });

    it('is not sent when nobody had asked for it yet', async () => {
      const createdAt = new Date(TICK - 30 * MINUTE);
      expect(await remind(lateBy(40), { createdAt })).toBe(0);
    });

    it('is not sent for a task put back in service since', async () => {
      const { task } = row(10, 1);
      const plannedSince = new Date(TICK - 30 * MINUTE);
      expect(
        await remind(lateBy(40), { task: { ...task, plannedSince } }),
      ).toBe(0);
    });

    it('is not sent again when the deadline has moved since', async () => {
      const kind = `reminder:10:${format(new Date(lateBy(40)), 'yyyy-MM-dd')}`;
      await client.notification.create({
        data: { taskId: 1, kind, sentAt: new Date(lateBy(60)) },
      });
      expect(await remind(lateBy(40))).toBe(0);
    });
  });
});
