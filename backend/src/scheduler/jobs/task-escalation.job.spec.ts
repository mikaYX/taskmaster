import { TaskEscalationJob } from './task-escalation.job';

const mockRun = jest.fn();
const mockReceipts = jest.fn();
jest.mock('../../notifications/unique-delivery', () => ({
  UniqueDelivery: jest.fn().mockImplementation(() => ({
    run: mockRun,
    escalationReceipts: mockReceipts,
  })),
}));
jest.mock('../../tasks/planning-context', () => ({
  loadPlanningContext: jest.fn().mockResolvedValue({
    countryForSite: () => 'FR',
    windowDefaults: {},
    fromCompletion: async () => undefined,
    rulesFor: () => ({}),
  }),
}));

const NOW = new Date('2026-12-03T12:00:00Z');
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
/** An occurrence of `iso` due that day at 08:00 UTC. */
const instance = (iso: string) => ({
  date: day(iso),
  periodEnd: new Date(`${iso}T08:00:00Z`),
});

function setup(options: {
  statuses: { instanceDate: Date; status: string }[];
  instances: ReturnType<typeof instance>[];
  closed?: Date[];
  delivered?: string[];
  delayHours?: number;
  enabledAt?: Date;
}) {
  const row = {
    taskId: 7,
    delayHours: options.delayHours ?? 2,
    enabledAt: options.enabledAt ?? day('2026-01-01'),
    task: { siteId: 1 },
  };
  const prisma = {
    client: {
      taskEscalation: { findMany: jest.fn().mockResolvedValue([row]) },
      status: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            options.statuses.map((s) => ({ taskId: 7, ...s })),
          ),
      },
      correctiveAction: {
        findMany: jest.fn().mockResolvedValue(
          (options.closed ?? []).map((instanceDate) => ({
            taskId: 7,
            instanceDate,
          })),
        ),
      },
    },
  };
  mockReceipts.mockResolvedValue(new Set(options.delivered ?? []));
  mockRun.mockImplementation(
    async (_: number, __: unknown, send: () => Promise<void>) => {
      await send();
      return true;
    },
  );
  const notifications = {
    dispatchEscalation: jest.fn().mockResolvedValue(undefined),
  };
  const job = new TaskEscalationJob(
    prisma as never,
    {} as never,
    notifications as never,
    { computeInstances: () => options.instances } as never,
    { register: jest.fn() } as never,
  );
  const sent = () =>
    notifications.dispatchEscalation.mock.calls.map(
      ([, context]) => context.instanceDate,
    );
  return { job, notifications, sent, prisma };
}

describe('TaskEscalationJob', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('escalates a missed occurrence once its delay has passed', async () => {
    const { job, sent } = setup({
      instances: [instance('2026-12-03')],
      statuses: [{ instanceDate: day('2026-12-03'), status: 'MISSING' }],
    });
    await job.execute();
    expect(sent()).toEqual(['2026-12-03']);
  });

  it('waits for the delay', async () => {
    const { job, sent } = setup({
      delayHours: 24,
      instances: [instance('2026-12-03')],
      statuses: [{ instanceDate: day('2026-12-03'), status: 'MISSING' }],
    });
    await job.execute();
    expect(sent()).toEqual([]);
  });

  it('ignores old history and deadlines before activation', async () => {
    const instances = [instance('2026-11-20'), instance('2026-12-02')];
    const statuses = instances.map((i) => ({
      instanceDate: i.date,
      status: 'MISSING',
    }));
    const old = setup({ instances, statuses });
    await old.job.execute();
    expect(old.sent()).toEqual(['2026-12-02']);

    jest.clearAllMocks();
    const fresh = setup({ instances, statuses, enabledAt: NOW });
    await fresh.job.execute();
    expect(fresh.sent()).toEqual([]);
  });

  it('leaves alone a resolved occurrence or one already escalated', async () => {
    const dates = ['2026-12-01', '2026-12-02', '2026-12-03'];
    const { job, sent } = setup({
      delayHours: 1,
      instances: dates.map(instance),
      statuses: [
        // 12-01 was validated since: it is no longer returned as unresolved.
        { instanceDate: day('2026-12-02'), status: 'FAILED' },
        { instanceDate: day('2026-12-03'), status: 'MISSING' },
      ],
      closed: [day('2026-12-02')],
      delivered: ['7:2026-12-03'],
    });
    await job.execute();
    expect(sent()).toEqual([]);
  });

  it('treats an action still awaiting validation as unresolved', async () => {
    const { job, sent, prisma } = setup({
      delayHours: 1,
      instances: [instance('2026-12-03')],
      statuses: [{ instanceDate: day('2026-12-03'), status: 'FAILED' }],
    });
    await job.execute();
    // Only closed actions count as handled: OPEN and PENDING ones are not asked for.
    expect(prisma.client.correctiveAction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ state: 'CLOSED' }),
      }),
    );
    expect(sent()).toHaveLength(1);
  });

  it('keeps going when one delivery fails', async () => {
    const instances = [instance('2026-12-02'), instance('2026-12-03')];
    const { job, notifications, sent } = setup({
      instances,
      statuses: instances.map((i) => ({
        instanceDate: i.date,
        status: 'FAILED',
      })),
    });
    notifications.dispatchEscalation.mockRejectedValueOnce(new Error('down'));
    await job.execute();
    expect(sent()).toEqual(['2026-12-02', '2026-12-03']);
  });
});
