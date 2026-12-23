import { AuditScheduler } from '../scheduler/audit.scheduler';
import { PLANNING_RULES_SINCE } from '../closures/planning-rules-since.service';
import { InstanceService } from './instance.service';
import { RecurrenceService } from './recurrence.service';
import { TasksService } from './tasks.service';

type Row = Record<string, any>;

/** The few Prisma filters used here, applied to rows in memory. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([field, wanted]) => {
    if (field === 'OR') return wanted.some((w: Row) => matches(row, w));
    if (field === 'AND') return wanted.every((w: Row) => matches(row, w));
    if (field === 'taskId_instanceDate') return matches(row, wanted);
    const value = row[field];
    const time = (v: any) => (v instanceof Date ? v.getTime() : v);
    if (wanted === null || typeof wanted !== 'object' || wanted instanceof Date)
      return time(value) === time(wanted);
    return Object.entries(wanted).every(([op, w]: [string, any]) => {
      if (op === 'in') return w.includes(value);
      if (op === 'gte') return value != null && time(value) >= time(w);
      if (op === 'lte') return value != null && time(value) <= time(w);
      if (op === 'lt') return value != null && time(value) < time(w);
      throw new Error(`Filter ${op} is not known by this test`);
    });
  });
}

/** Board, sign-off and audit on the same task, as time goes by. */
function setUp(over: Row = {}, options: { rulesSince?: string } = {}) {
  const task: Row = {
    id: 1,
    siteId: 1,
    name: 'Inspection',
    startDate: new Date('2026-01-05'),
    endDate: null,
    activeUntil: null,
    deletedAt: null,
    createdAt: new Date('2026-01-02'),
    plannedSince: null,
    skipWeekends: false,
    skipHolidays: false,
    skipClosures: true,
    timezone: 'Europe/Paris',
    periodicity: 'daily',
    rrule: 'FREQ=DAILY',
    recurrenceMode: 'ON_SCHEDULE',
    useGlobalWindowDefaults: true,
    executionChecklist: [],
    userAssignments: [{ userId: 7, user: { id: 7, username: 'sam' } }],
    groupAssignments: [],
    delegations: [],
    overrides: [],
    ...over,
  };
  const statuses: Row[] = [];
  const save = (data: Row) => {
    statuses.push({ updatedAt: new Date(), ...data });
    return Promise.resolve(data);
  };
  /** Like Prisma: the exceptions are only there when asked for, and the asked ones. */
  const load = ({ include }: Row) => {
    const { overrides, ...row } = task;
    if (!include?.overrides) return row;
    const { where } = include.overrides;
    return {
      ...row,
      overrides: overrides.filter((o: Row) => matches(o, where)),
    };
  };
  const client = {
    task: {
      findMany: (args: Row) =>
        Promise.resolve(
          [task]
            .filter((row) => matches(row, args.where))
            .map(() => load(args)),
        ),
      findUnique: (args: Row) => Promise.resolve(load(args)),
      update: ({ data }: Row) => {
        for (const [key, value] of Object.entries(data))
          if (value !== undefined) task[key] = value;
        return Promise.resolve(task);
      },
    },
    status: {
      findMany: ({ where }: Row) =>
        Promise.resolve(statuses.filter((row) => matches(row, where))),
      findUnique: ({ where }: Row) =>
        Promise.resolve(statuses.find((row) => matches(row, where)) ?? null),
      findFirst: ({ where }: Row) =>
        Promise.resolve(
          statuses
            .filter((row) => matches(row, where))
            .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null,
        ),
      count: ({ where }: Row) =>
        Promise.resolve(statuses.filter((row) => matches(row, where)).length),
      create: ({ data }: Row) => save(data),
      upsert: ({ where, create, update }: Row) => {
        const row = statuses.find((s) => matches(s, where));
        if (!row) return save(create);
        return Promise.resolve(
          Object.assign(row, update, { updatedAt: new Date() }),
        );
      },
    },
    closure: { findMany: () => Promise.resolve([]) },
    site: { findMany: () => Promise.resolve([]) },
    config: {
      findUnique: ({ where }: Row) =>
        Promise.resolve(
          where.key === PLANNING_RULES_SINCE && options.rulesSince
            ? { value: options.rulesSince }
            : null,
        ),
    },
    user: { findUnique: () => Promise.resolve({ username: 'sam' }) },
    notification: { findMany: () => Promise.resolve([]) },
    $transaction: () => Promise.reject(new Error('no alert in this test')),
  };
  const prisma = {
    client,
    buildSiteFilter: () => ({}),
    getUserSiteIds: () => [1],
    isSuperAdmin: () => false,
  };
  const settings = { getRawValue: () => Promise.resolve(undefined) };
  const instances = new InstanceService(new RecurrenceService());
  const service = new TasksService(
    prisma as never,
    {} as never,
    settings as never,
    instances,
    { logDiff: jest.fn() } as never,
    {} as never,
    {} as never,
  );
  const scheduler = new AuditScheduler(
    prisma as never,
    instances,
    {} as never,
    settings as never,
    {} as never,
    { register: jest.fn() } as never,
  );

  const at = (iso: string) => jest.setSystemTime(new Date(iso));
  const day = (row: Row) => row.instanceDate.toISOString().slice(0, 10);
  return {
    task,
    service,
    at,
    /** Days marked as missed so far. The alerts themselves are tested elsewhere. */
    missed: async (iso: string) => {
      at(iso);
      await scheduler.work().catch((error: Error) => {
        if (error.message !== 'no alert in this test') throw error;
      });
      return statuses.filter((s) => s.status === 'MISSING').map(day);
    },
    /** `day status` of what the board shows between two instants. */
    board: async (iso: string, from = iso, to = iso) => {
      at(iso);
      const { items } = await service.getBoardItems(
        new Date(from),
        new Date(to),
        7,
        [],
        true,
      );
      return items.map((i) => `${i.instanceDate} ${i.status}`);
    },
    close: (date: string, over: Row = {}, role = 'USER') =>
      service.setStatus(
        1,
        { date, status: 'SUCCESS', ...over } as never,
        7,
        role,
      ),
    done: (date: string) =>
      save({ taskId: 1, instanceDate: new Date(date), status: 'SUCCESS' }),
  };
}

const CHECKLIST = {
  executionChecklist: [
    { id: 'check', label: 'Inspect', kind: 'CHECK', required: true },
  ],
};
const ANSWERS = { executionAnswers: [{ id: 'check', value: true }] };

describe('an occurrence from the board to the audit', () => {
  beforeEach(() =>
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }),
  );
  afterEach(() => jest.useRealTimers());

  describe('in the time zone of the task', () => {
    it('shows the task of the day as soon as its window opens, in the Americas', async () => {
      const { board } = setUp({ timezone: 'America/New_York' });
      // 09:00 in New York, window from 08:00 to 18:00.
      expect(await board('2026-06-10T13:00:00Z')).toEqual([
        '2026-06-10 RUNNING',
      ]);
      // 07:30: not open yet.
      expect(await board('2026-06-10T11:30:00Z')).toEqual([]);
    });

    it('marks it as missed when its window closes, not hours later', async () => {
      const { missed } = setUp({
        timezone: 'America/New_York',
        startDate: new Date('2026-06-11'),
      });
      expect(await missed('2026-06-10T21:55:00Z')).toEqual([]);
      expect(await missed('2026-06-10T22:05:00Z')).toEqual(['2026-06-10']);
    });
  });

  describe('skipped or moved', () => {
    const weekly = { rrule: 'FREQ=WEEKLY;BYDAY=MO', periodicity: 'weekly' };

    it('stays skipped for the whole of its week', async () => {
      // Its first day is before the range read on the 10th.
      const { board } = setUp({
        ...weekly,
        overrides: [{ action: 'SKIP', originalDate: new Date('2026-06-08') }],
      });
      expect(await board('2026-06-08T09:00:00Z')).toEqual([]);
      expect(await board('2026-06-10T09:00:00Z')).toEqual([]);
    });

    it('can be signed off with its checklist on its new day', async () => {
      const { at, close, board } = setUp({
        ...CHECKLIST,
        rrule: 'FREQ=WEEKLY;BYDAY=MO',
        overrides: [
          {
            action: 'MOVE',
            originalDate: new Date('2026-06-08'),
            targetDate: new Date('2026-06-10'),
          },
        ],
      });
      at('2026-06-10T09:00:00Z');
      await close('2026-06-10', ANSWERS);
      expect(await board('2026-06-10T10:00:00Z')).toEqual([
        '2026-06-10 SUCCESS',
      ]);
    });
  });

  describe('of a yearly task lasting several months', () => {
    const yearly = {
      periodicity: 'yearly',
      rrule: 'FREQ=YEARLY',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-30'),
      createdAt: new Date('2025-12-01'),
    };

    it('stays on the board until its deadline', async () => {
      const { board, done } = setUp(yearly);
      expect(await board('2026-05-20T09:00:00Z')).toEqual([
        '2026-01-01 RUNNING',
      ]);
      await done('2026-01-01');
      expect(await board('2026-05-21T09:00:00Z')).toEqual([
        '2026-01-01 SUCCESS',
      ]);
    });

    it('is missed after its deadline', async () => {
      const { missed } = setUp(yearly, { rulesSince: '2026-04-01T00:00:00Z' });
      expect(await missed('2026-06-30T12:00:00Z')).toEqual([]);
      expect(await missed('2026-06-30T17:00:00Z')).toEqual(['2026-01-01']);
      expect(await missed('2026-07-01T17:00:00Z')).toEqual(['2026-01-01']);
    });

    it.each([
      ['due before the update', yearly, '2026-07-02T00:00:00Z'],
      [
        'due before its creation',
        { ...yearly, createdAt: new Date('2026-07-02') },
        '2026-04-01T00:00:00Z',
      ],
    ])('is not missed when it was %s', async (_name, task, rulesSince) => {
      const { missed } = setUp(task, { rulesSince });
      expect(await missed('2026-07-10T09:00:00Z')).toEqual([]);
    });

    it('is not missed when it was done, however long ago', async () => {
      const { missed, done } = setUp(yearly, {
        rulesSince: '2026-04-01T00:00:00Z',
      });
      await done('2026-01-01');
      expect(await missed('2026-07-10T09:00:00Z')).toEqual([]);
    });
  });

  describe('planned from the last completion', () => {
    const fromCompletion = {
      recurrenceMode: 'FROM_COMPLETION',
      startDate: new Date('2026-06-08'),
    };

    it('is due within the window of its day', async () => {
      const { board, missed } = setUp(fromCompletion);
      expect(await missed('2026-06-08T00:10:00Z')).toEqual([]);
      expect(await board('2026-06-08T09:00:00Z')).toEqual([
        '2026-06-08 RUNNING',
      ]);
      expect(await missed('2026-06-08T15:55:00Z')).toEqual([]);
      expect(await missed('2026-06-08T16:05:00Z')).toEqual(['2026-06-08']);
    });

    it('is signed off on its own calendar, not on the one of the rule', async () => {
      const { at, close, board, missed } = setUp({
        ...fromCompletion,
        ...CHECKLIST,
        rrule: 'FREQ=DAILY;INTERVAL=3',
      });
      at('2026-06-08T10:00:00Z');
      await close('2026-06-08', ANSWERS);
      expect(await board('2026-06-11T09:00:00Z')).toEqual([
        '2026-06-11 RUNNING',
      ]);
      at('2026-06-11T12:00:00Z');
      await close('2026-06-11', ANSWERS);
      // The next one follows this completion.
      expect(await board('2026-06-13T12:30:00Z')).toEqual([]);
      expect(await missed('2026-06-14T09:00:00Z')).toEqual([]);
      expect(await board('2026-06-14T12:30:00Z')).toEqual([
        '2026-06-14 RUNNING',
      ]);
    });

    it('can still be corrected by an administrator once recorded', async () => {
      const { at, close } = setUp({ ...fromCompletion, ...CHECKLIST });
      at('2026-06-08T10:00:00Z');
      await close('2026-06-08', ANSWERS);
      await expect(
        close(
          '2026-06-08',
          { status: 'FAILED', comment: 'Wrong meter', ...ANSWERS },
          'SUPER_ADMIN',
        ),
      ).resolves.toMatchObject({ status: 'FAILED' });
    });
  });

  describe('of a task put back in service', () => {
    it('is not missed for the days the task was stopped', async () => {
      const { service, at, missed, done, board, task } = setUp({
        activeUntil: new Date('2026-05-10'),
        startDate: new Date('2026-05-09'),
      });
      await done('2026-05-09');
      await done('2026-05-10');
      at('2026-06-10T09:00:00Z');
      await service.reactivate(1);
      expect(task.activeUntil).toBeNull();

      expect(await missed('2026-06-10T09:05:00Z')).toEqual([]);
      // Nothing to do on the board either, but what was done stays.
      expect(
        await board(
          '2026-06-10T09:05:00Z',
          '2026-05-09T00:00:00Z',
          '2026-06-10T09:05:00Z',
        ),
      ).toEqual([
        '2026-05-09 SUCCESS',
        '2026-05-10 SUCCESS',
        '2026-06-10 RUNNING',
      ]);
      // From now on it is due.
      expect(await missed('2026-06-11T17:00:00Z')).toEqual([
        '2026-06-10',
        '2026-06-11',
      ]);
    });

    it('keeps the days due so far when it was not stopped', async () => {
      const { service, at, missed } = setUp({
        startDate: new Date('2026-06-09'),
      });
      at('2026-06-10T09:00:00Z');
      await service.reactivate(1);
      expect(await missed('2026-06-10T09:05:00Z')).toEqual(['2026-06-09']);
    });

    it('is not missed for the days it was deleted', async () => {
      const { service, at, missed } = setUp({
        deletedAt: new Date('2026-05-25T09:00:00Z'),
        startDate: new Date('2026-05-25'),
      });
      at('2026-06-10T09:00:00Z');
      await service.restore(1, 1);
      expect(await missed('2026-06-10T09:05:00Z')).toEqual([]);
      expect(await missed('2026-06-10T17:00:00Z')).toEqual(['2026-06-10']);
    });

    it('is due the same day when it is planned from the last completion', async () => {
      const { service, at, board, missed, done } = setUp({
        recurrenceMode: 'FROM_COMPLETION',
        rrule: 'FREQ=DAILY;INTERVAL=7',
        activeUntil: new Date('2026-05-10'),
      });
      at('2026-05-09T09:00:00Z');
      await done('2026-05-09');
      at('2026-06-10T09:00:00Z');
      await service.reactivate(1);
      expect(await board('2026-06-10T09:05:00Z')).toEqual([
        '2026-06-10 RUNNING',
      ]);
      expect(await missed('2026-06-10T17:00:00Z')).toEqual(['2026-06-10']);
    });
  });

  describe('of a task that is rescheduled', () => {
    const weekly = {
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      startDate: new Date('2026-06-01'),
    };

    it('does not miss the days it did not have before', async () => {
      const { service, at, missed, done } = setUp(weekly);
      await done('2026-06-01');
      at('2026-06-11T09:00:00Z');
      await service.update(1, { rrule: 'FREQ=DAILY' } as never);
      expect(await missed('2026-06-11T09:05:00Z')).toEqual([]);
      expect(await missed('2026-06-11T17:00:00Z')).toEqual(['2026-06-11']);
    });

    it.each([
      ['the same rule written differently', { rrule: 'RRULE:FREQ=DAILY' }],
      ['new hours', { useGlobalWindowDefaults: true, dueOffset: 0 }],
      ['another name', { name: 'Round' }],
    ])('keeps what was due with %s', async (_name, change) => {
      const { service, at, missed } = setUp({
        startDate: new Date('2026-06-09'),
      });
      at('2026-06-10T09:00:00Z');
      await service.update(1, change as never);
      expect(await missed('2026-06-10T09:05:00Z')).toEqual(['2026-06-09']);
    });
  });
});
