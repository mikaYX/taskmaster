import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { cookieNamed, createE2eApp, loginCookies } from './helpers/e2e-app';

/**
 * Two sites on a real database: whatever the route, an account or an API key of the first
 * one neither reads nor changes the tasks of the second one, and an account without a site
 * reaches nothing. Every refusal also checks that the rows of the second site are intact.
 */
describe('Site isolation (E2E)', () => {
  const PASSWORD = 'Isolation-Passw0rd!';
  const DAY = '2026-06-10';

  let app: INestApplication;
  let prisma: PrismaService;
  let siteA: number;
  let siteB: number;
  const users: Record<string, number> = {};
  const cookies: Record<string, string> = {};
  let apiKey: string;
  let mine: number;
  let theirs: number;
  let theirSchedule: number;
  let theirDelegation: number;

  const http = () => request(app.getHttpServer());
  const as = (who: string, req: request.Test) =>
    req.set('Cookie', cookies[who]);
  const withKey = (req: request.Test, site: number) =>
    req.set('X-API-Key', apiKey).set('X-Site-Id', String(site));

  const createTask = (name: string, siteId: number, assignee: number) =>
    prisma.client.task.create({
      data: {
        name,
        description: name,
        periodicity: 'daily',
        rrule: 'FREQ=DAILY',
        startDate: new Date('2026-01-01'),
        skipWeekends: false,
        skipHolidays: false,
        siteId,
        userAssignments: { create: { userId: assignee, siteId } },
        statuses: {
          create: { instanceDate: new Date(DAY), status: 'RUNNING' },
        },
      },
    });

  /** Everything held by the second site, to compare before and after a refusal. */
  const theirRows = async () => {
    const task = await prisma.client.task.findUnique({
      where: { id: theirs },
      include: {
        statuses: true,
        schedules: true,
        userAssignments: true,
        groupAssignments: true,
        overrides: true,
        delegations: { include: { targetUsers: true, targetGroups: true } },
      },
    });
    const accounts = await prisma.client.user.findMany({
      where: { id: { in: [users.workerB, users.shared] } },
      include: { sites: { orderBy: { siteId: 'asc' } } },
      orderBy: { id: 'asc' },
      // The sign-in is not part of what is compared.
      omit: { updatedAt: true },
    });
    const count = await prisma.client.task.count({ where: { siteId: siteB } });
    return JSON.stringify({ task, accounts, count });
  };

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const db = prisma.client;
    const tag = Date.now().toString(36).toUpperCase();

    siteA = (
      await db.site.create({ data: { code: `A${tag}`, name: 'Site A' } })
    ).id;
    siteB = (
      await db.site.create({ data: { code: `B${tag}`, name: 'Site B' } })
    ).id;

    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const account = async (
      key: string,
      role: 'SUPER_ADMIN' | 'MANAGER' | 'USER',
      sites: number[],
    ) => {
      const { id } = await db.user.create({
        data: {
          username: `${key}-${tag}`.toLowerCase(),
          email: `${key}-${tag}@example.test`.toLowerCase(),
          passwordHash,
          role,
          sites: {
            create: sites.map((siteId, i) => ({ siteId, isDefault: i === 0 })),
          },
        },
      });
      users[key] = id;
    };
    await account('admin', 'SUPER_ADMIN', []);
    await account('managerA', 'MANAGER', [siteA]);
    await account('managerAB', 'MANAGER', [siteA, siteB]);
    await account('workerA', 'USER', [siteA]);
    await account('workerB', 'USER', [siteB]);
    await account('shared', 'USER', [siteA, siteB]);
    await account('managerNone', 'MANAGER', []);
    await account('workerNone', 'USER', []);

    for (const key of Object.keys(users)) {
      cookies[key] = cookieNamed(
        await loginCookies(app, `${key}-${tag}`.toLowerCase(), PASSWORD),
        'access_token',
      )!;
    }

    mine = (await createTask('Task of A', siteA, users.managerA)).id;
    theirs = (await createTask('Task of B', siteB, users.workerB)).id;
    theirSchedule = (
      await db.schedule.create({
        data: { taskId: theirs, rrule: 'FREQ=DAILY', siteId: siteB },
      })
    ).id;
    theirDelegation = (
      await db.taskDelegation.create({
        data: {
          taskId: theirs,
          startAt: new Date('2026-06-01T00:00:00Z'),
          endAt: new Date('2026-06-30T00:00:00Z'),
          targetUsers: { create: { userId: users.workerB } },
        },
      })
    ).id;

    const key = 'TASK_OCCURRENCE_OVERRIDES_ENABLED';
    await db.config.upsert({
      where: { key },
      update: { value: 'true' },
      create: { key, value: 'true' },
    });

    const created = await as('admin', http().post('/api/auth/api-keys'))
      .send({
        name: `isolation-${tag}`,
        scopes: ['task:read', 'task:create', 'task:update', 'task:delete'],
        siteIds: [siteA],
      })
      .expect(201);
    apiKey = created.body.apiKey;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  type Attempt = [name: string, send: () => request.Test];

  const readsOfTheirTask: Attempt[] = [
    ['task', () => http().get(`/api/tasks/${theirs}`)],
    ['procedure', () => http().get(`/api/tasks/${theirs}/procedure`)],
    ['status', () => http().get(`/api/status/task/${theirs}/date/${DAY}`)],
  ];

  const writesByAnyone: Attempt[] = [
    [
      'set the status',
      () =>
        http()
          .post(`/api/tasks/${theirs}/status`)
          .send({ date: DAY, status: 'SUCCESS' }),
    ],
  ];

  const writesByManagers: Attempt[] = [
    [
      'edit',
      () => http().put(`/api/tasks/${theirs}`).send({ name: 'Taken over' }),
    ],
    ['deactivate', () => http().patch(`/api/tasks/${theirs}/deactivate`)],
    ['reactivate', () => http().patch(`/api/tasks/${theirs}/reactivate`)],
    ['run', () => http().post(`/api/tasks/${theirs}/run`)],
    [
      'remove the procedure',
      () => http().delete(`/api/tasks/${theirs}/procedure`),
    ],
    [
      'assign a person',
      () =>
        http()
          .post(`/api/tasks/${theirs}/users`)
          .send({ ids: [users.workerA] }),
    ],
    [
      'remove an assignee',
      () =>
        http()
          .delete(`/api/tasks/${theirs}/users`)
          .send({ ids: [users.workerB] }),
    ],
    [
      'remove a team',
      () =>
        http()
          .delete(`/api/tasks/${theirs}/groups`)
          .send({ ids: [1] }),
    ],
    [
      'move an occurrence',
      () =>
        http().post(`/api/tasks/${theirs}/occurrences/override`).send({
          originalDate: DAY,
          action: 'MOVE',
          targetDate: '2026-06-12',
        }),
    ],
    [
      'restore an occurrence',
      () =>
        http().delete(
          `/api/tasks/${theirs}/occurrences/override?originalDate=${DAY}`,
        ),
    ],
    [
      'save a status',
      () =>
        http()
          .post('/api/status')
          .send({ taskId: theirs, instanceDate: DAY, status: 'SUCCESS' }),
    ],
    [
      'delete a status',
      () => http().delete(`/api/status/task/${theirs}/date/${DAY}`),
    ],
    [
      'create a schedule',
      () =>
        http().post('/api/schedules').send({
          taskId: theirs,
          recurrenceMode: 'ON_SCHEDULE',
          rrule: 'FREQ=DAILY',
        }),
    ],
    ['read a schedule', () => http().get(`/api/schedules/${theirSchedule}`)],
    [
      'edit a schedule',
      () => http().put(`/api/schedules/${theirSchedule}`).send({ label: 'X' }),
    ],
    [
      'pause a schedule',
      () => http().patch(`/api/schedules/${theirSchedule}/pause`),
    ],
    [
      'resume a schedule',
      () => http().patch(`/api/schedules/${theirSchedule}/resume`),
    ],
    [
      'delete a schedule',
      () => http().delete(`/api/schedules/${theirSchedule}`),
    ],
    [
      'read the delegations',
      () => http().get(`/api/tasks/${theirs}/delegations`),
    ],
    [
      'create a delegation',
      () =>
        http()
          .post(`/api/tasks/${theirs}/delegations`)
          .send({
            startAt: '2026-07-01T00:00:00Z',
            endAt: '2026-07-02T00:00:00Z',
            targetUserIds: [users.workerA],
          }),
    ],
    [
      'edit a delegation',
      () =>
        http()
          .patch(`/api/tasks/${theirs}/delegations/${theirDelegation}`)
          .send({ reason: 'X' }),
    ],
    [
      'delete a delegation',
      () =>
        http().delete(`/api/tasks/${theirs}/delegations/${theirDelegation}`),
    ],
  ];

  const refused = async (attempt: request.Test) => {
    const before = await theirRows();
    const res = await attempt;
    expect([403, 404]).toContain(res.status);
    expect(await theirRows()).toBe(before);
  };

  describe.each(['managerA', 'managerNone', 'workerA', 'workerNone'])(
    '%s on a task of the other site',
    (who) => {
      it.each([...readsOfTheirTask, ...writesByAnyone])(
        'cannot: %s',
        async (_name, send) => {
          await refused(as(who, send()));
        },
      );
    },
  );

  describe.each(['managerA', 'managerNone'])(
    '%s on the settings of a task of the other site',
    (who) => {
      it.each(writesByManagers)('cannot: %s', async (_name, send) => {
        await refused(as(who, send()));
      });
    },
  );

  it.each(['managerA', 'managerNone', 'workerA', 'workerNone'])(
    '%s sees none of the other site in the lists',
    async (who) => {
      const ids = async (url: string) => {
        const res = await as(who, http().get(url));
        expect({ url, status: res.status }).toEqual({ url, status: 200 });
        return JSON.stringify(res.body);
      };
      for (const url of [
        '/api/tasks',
        '/api/tasks/archived',
        '/api/schedules',
        `/api/schedules?siteId=${siteB}`,
        `/api/schedules?taskId=${theirs}`,
        `/api/tasks/board?start=${DAY}&end=${DAY}`,
      ]) {
        const body = await ids(url);
        expect(body).not.toContain('Task of B');
        expect(body).not.toContain(`"taskId":${theirs}`);
      }
      // The history of a task is a list: empty rather than refused.
      const history = await as(who, http().get(`/api/status/task/${theirs}`));
      if (history.status === 200) expect(history.body).toEqual([]);
      else expect([403, 404]).toContain(history.status);
    },
  );

  it('counts the occurrences of the day within the sites of the caller', async () => {
    const day = new Date(new Date().toISOString().slice(0, 10));
    for (const taskId of [mine, theirs]) {
      await prisma.client.status.create({
        data: { taskId, instanceDate: day, status: 'FAILED' },
      });
    }

    const failed = async (who: string) => {
      const res = await as(who, http().get('/api/dashboard/stats')).expect(200);
      return res.body.failed as number;
    };
    expect(await failed('managerA')).toBe(1);
    expect(await failed('managerAB')).toBe(2);
    expect(await failed('managerNone')).toBe(0);
  });

  it.each(['managerNone', 'workerNone'])(
    '%s has no site and sees no task at all',
    async (who) => {
      const list = await as(who, http().get('/api/tasks')).expect(200);
      expect(JSON.stringify(list.body)).not.toContain('Task of');
      await as(who, http().get(`/api/tasks/${mine}`)).expect(404);

      const range = `startDate=${DAY}&endDate=${DAY}`;
      for (const url of [
        `/api/analytics/overview?${range}`,
        `/api/analytics/trend?${range}`,
        `/api/analytics/by-task?${range}`,
        ...(who === 'managerNone' ? [`/api/analytics/by-user?${range}`] : []),
        '/api/groups',
      ]) {
        const res = await as(who, http().get(url));
        expect({ url, status: res.status }).toEqual({ url, status: 200 });
        expect(JSON.stringify(res.body)).not.toContain('Task of');
      }
    },
  );

  describe('API key used for the first site', () => {
    it.each([
      ...readsOfTheirTask.slice(0, 1),
      ...writesByManagers.slice(0, 1),
    ] as Attempt[])('cannot: %s', async (_name, send) => {
      await refused(withKey(send(), siteA));
    });

    it.each(['COMPLETE_TASK', 'DELETE_TASK'])(
      'cannot run %s on the other site',
      async (action) => {
        await refused(
          withKey(
            http()
              .post('/api/integrations/webhooks/incoming')
              .send({
                source: 'test',
                action,
                payload: { taskId: theirs, instanceDate: DAY },
              }),
            siteA,
          ),
        );
      },
    );

    it('completes then deletes a task of its site, with nobody as the author', async () => {
      const task = await createTask('Webhook', siteA, users.workerA);
      const run = (action: string) =>
        withKey(
          http()
            .post('/api/integrations/webhooks/incoming')
            .send({
              source: 'test',
              action,
              payload: { taskId: task.id, instanceDate: DAY },
            }),
          siteA,
        ).expect(200);

      await run('COMPLETE_TASK');
      expect(
        await prisma.client.status.findFirst({ where: { taskId: task.id } }),
      ).toMatchObject({ status: 'SUCCESS', updatedByUserId: null });

      await run('DELETE_TASK');
      const deleted = await prisma.client.task.findUnique({
        where: { id: task.id },
      });
      expect(deleted!.deletedAt).not.toBeNull();
      expect(deleted!.deletedBy).toBeNull();
    });
  });

  describe('API key limited to its sites', () => {
    const listTasks = (key: string, site: number) =>
      http()
        .get('/api/tasks')
        .set('X-API-Key', key)
        .set('X-Site-Id', String(site));
    const newKey = (body: object, url = '/api/auth/api-keys') =>
      as('admin', http().post(url)).send({
        name: 'limited',
        scopes: ['task:read'],
        ...body,
      });

    it('is refused on a site it was not given', async () => {
      await withKey(http().get('/api/tasks'), siteA).expect(200);
      await withKey(http().get('/api/tasks'), siteB).expect(403);
    });

    it.each(['/api/auth/api-keys', '/api/settings/api-keys'])(
      'is created on open sites only (%s)',
      async (url) => {
        const closed = await prisma.client.site.create({
          data: {
            code: `C${Date.now().toString(36)}`.toUpperCase(),
            name: 'Closed',
            isActive: false,
          },
        });
        await newKey({}, url).expect(400);
        await newKey({ siteIds: [] }, url).expect(400);
        await newKey({ siteIds: [siteA, 999_999] }, url).expect(400);
        await newKey({ siteIds: [closed.id] }, url).expect(400);
        const created = await newKey({ siteIds: [siteB] }, url).expect(201);
        await listTasks(created.body.apiKey, siteB).expect(200);
        await listTasks(created.body.apiKey, siteA).expect(403);
      },
    );

    it('keeps its sites when rotated', async () => {
      const first = await newKey({ siteIds: [siteB] }).expect(201);
      const next = await as(
        'admin',
        http().post(`/api/auth/api-keys/${first.body.id}/rotate`),
      ).expect(200);
      await listTasks(next.body.apiKey, siteA).expect(403);

      const list = await as('admin', http().get('/api/auth/api-keys')).expect(
        200,
      );
      expect(
        (list.body as { id: number; siteIds: number[] }[]).find(
          (key) => key.id === next.body.id,
        )?.siteIds,
      ).toEqual([siteB]);
    });

    it('leaves a key created before the limit as it was', async () => {
      const raw = `sk_${createHash('sha256').update(String(Date.now())).digest('hex')}`;
      await prisma.client.apiKey.create({
        data: {
          name: 'older',
          keyPrefix: raw.slice(0, 8),
          hashedKey: createHash('sha256').update(raw).digest('hex'),
          scopes: ['task:read'],
        },
      });
      await listTasks(raw, siteA).expect(200);
      await listTasks(raw, siteB).expect(200);
      await http().get('/api/tasks').set('X-API-Key', raw).expect(403);
    });
  });

  describe('accounts', () => {
    it.each([
      [
        'change the address of an account shared with another site',
        () =>
          http()
            .put(`/api/users/${users.shared}`)
            .send({ email: 'taken@example.test' }),
      ],
      [
        'reset the password of an account shared with another site',
        () =>
          http()
            .post(`/api/users/${users.shared}/reset-password`)
            .send({ password: 'An0ther-Passw0rd!' }),
      ],
      [
        'delete an account shared with another site',
        () => http().delete(`/api/users/${users.shared}`),
      ],
      [
        'bring in an account of the other site',
        () =>
          http()
            .post(`/api/sites/${siteA}/users/${users.workerB}`)
            .send({ isDefault: true }),
      ],
      [
        'bring in a super administrator',
        () =>
          http()
            .post(`/api/sites/${siteA}/users/${users.admin}`)
            .send({ isDefault: true }),
      ],
    ] as Attempt[])('a manager of one site cannot %s', async (_name, send) => {
      await refused(as('managerA', send()));
    });

    it('a manager of both sites can change the shared account', async () => {
      await as(
        'managerAB',
        http().put(`/api/users/${users.shared}`).send({ fullname: 'Shared' }),
      ).expect(200);
    });
  });

  describe('what stays allowed', () => {
    // The page sends every field it shows, and the rule only when it was changed.
    it('a manager saves a task without touching its recurrence', async () => {
      const edit = (body: object) =>
        as('managerA', http().put(`/api/tasks/${mine}`).send(body));
      const saved = await edit({ periodicity: 'daily', rrule: 'FREQ=DAILY' });
      expect(saved.status).toBe(200);

      const { body } = await edit({
        name: 'Task of A',
        periodicity: 'daily',
        skipWeekends: false,
      }).expect(200);
      expect(body.rrule).toBe('FREQ=DAILY');

      await edit({ rrule: 'FREQ=DAILY;INTERVAL=0' }).expect(400);
      // Another periodicity with the former rule would contradict it.
      await edit({ periodicity: 'weekly' }).expect(400);
    });

    it('a manager handles a task of their site from end to end', async () => {
      const on = (req: request.Test) => as('managerA', req);
      await on(http().get(`/api/tasks/${mine}`)).expect(200);
      await on(
        http().put(`/api/tasks/${mine}`).send({ name: 'Task of A, renamed' }),
      ).expect(200);
      await on(
        http().post('/api/status').send({
          taskId: mine,
          instanceDate: DAY,
          status: 'SUCCESS',
        }),
      ).expect(200);
      // Same rule as on the board: a completed status is for administrators.
      await on(
        http().post('/api/status').send({
          taskId: mine,
          instanceDate: DAY,
          status: 'FAILED',
        }),
      ).expect(400);
      await on(http().delete(`/api/status/task/${mine}/date/${DAY}`)).expect(
        400,
      );
      const schedule = await on(
        http().post('/api/schedules').send({
          taskId: mine,
          recurrenceMode: 'ON_SCHEDULE',
          rrule: 'FREQ=DAILY',
        }),
      ).expect(201);
      expect(schedule.body.siteId ?? siteA).toBe(siteA);
      await on(
        http()
          .put(`/api/schedules/${schedule.body.id}`)
          .send({ siteId: siteB }),
      ).expect(400);
    });

    it('a notification link opens while another site is selected', async () => {
      await as('managerAB', http().get(`/api/tasks/${theirs}`))
        .set('X-Site-Id', String(siteA))
        .expect(200);
    });

    it('a super administrator reaches both sites, even with one selected', async () => {
      for (const id of [mine, theirs]) {
        await as('admin', http().get(`/api/tasks/${id}`))
          .set('X-Site-Id', String(siteA))
          .expect(200);
      }
    });

    it('a worker still completes a task of their site', async () => {
      const task = await createTask('For the worker', siteA, users.workerA);
      // A worker is refused once the window has closed: keep it open all day, as
      // this is about the site and must not depend on the time the suite runs.
      await prisma.client.task.update({
        where: { id: task.id },
        data: {
          useGlobalWindowDefaults: false,
          windowStartTime: '00:00',
          windowEndTime: '23:59',
        },
      });
      const today = new Date().toISOString().slice(0, 10);
      await as(
        'workerA',
        http()
          .post(`/api/tasks/${task.id}/status`)
          .send({ date: today, status: 'SUCCESS' }),
      ).expect((res) => expect(res.status).toBeLessThan(300));
    });
  });

  it('keeps the name of an internal file out of reach of the editor', async () => {
    await as(
      'managerA',
      http()
        .put(`/api/tasks/${mine}`)
        .send({ procedureUrl: 'local:task-1-secret.pdf' }),
    ).expect(400);

    await prisma.client.task.update({
      where: { id: mine },
      data: { procedureUrl: 'local:own.pdf' },
    });
    await as(
      'managerA',
      http().put(`/api/tasks/${mine}`).send({ procedureUrl: 'local:own.pdf' }),
    ).expect(200);
  });
});
