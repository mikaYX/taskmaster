import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { cookieNamed, createE2eApp, loginCookies } from './helpers/e2e-app';

/**
 * Only people and teams of the site of a task, or of a team, can be added to it. What is
 * already there stays, and a manager's directory holds the people of their sites.
 */
describe('People and teams of a site (E2E)', () => {
  const PASSWORD = 'Directory-Passw0rd!';

  let app: INestApplication;
  let prisma: PrismaService;
  let siteA: number;
  let siteB: number;
  let teamA: number;
  let teamB: number;
  const users: Record<string, number> = {};
  const cookies: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const as = (who: string, req: request.Test) =>
    req.set('Cookie', cookies[who]);

  const createTask = (assignees: number[] = []) =>
    prisma.client.task.create({
      data: {
        name: 'Directory',
        description: 'Directory',
        periodicity: 'daily',
        rrule: 'FREQ=DAILY',
        startDate: new Date('2026-01-01'),
        siteId: siteA,
        userAssignments: {
          create: assignees.map((userId) => ({ userId, siteId: siteA })),
        },
      },
    });
  const assigneesOf = async (taskId: number) =>
    (await prisma.client.taskAssignment.findMany({ where: { taskId } })).map(
      (row) => row.userId,
    );

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const db = prisma.client;
    const tag = Date.now().toString(36).toUpperCase();

    siteA = (
      await db.site.create({ data: { code: `DA${tag}`, name: 'Site A' } })
    ).id;
    siteB = (
      await db.site.create({ data: { code: `DB${tag}`, name: 'Site B' } })
    ).id;

    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const account = async (
      key: string,
      role: 'SUPER_ADMIN' | 'MANAGER' | 'USER',
      sites: number[],
    ) => {
      const username = `${key}-${tag}`.toLowerCase();
      users[key] = (
        await db.user.create({
          data: {
            username,
            passwordHash,
            role,
            sites: {
              create: sites.map((siteId, i) => ({
                siteId,
                isDefault: i === 0,
              })),
            },
          },
        })
      ).id;
    };
    await account('admin', 'SUPER_ADMIN', []);
    await account('manager', 'MANAGER', [siteA]);
    await account('workerA', 'USER', [siteA]);
    await account('workerB', 'USER', [siteB]);
    await account('lentB', 'USER', [siteB]);
    await account('shared', 'USER', [siteA, siteB]);
    for (const key of ['admin', 'manager']) {
      cookies[key] = cookieNamed(
        await loginCookies(app, `${key}-${tag}`.toLowerCase(), PASSWORD),
        'access_token',
      )!;
    }

    teamA = (
      await db.group.create({
        data: {
          name: `Team A ${tag}`,
          siteId: siteA,
          // Joined the team before the rule.
          members: { create: { userId: users.lentB } },
        },
      })
    ).id;
    teamB = (
      await db.group.create({ data: { name: `Team B ${tag}`, siteId: siteB } })
    ).id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  describe('assigning a task', () => {
    it.each(['manager', 'admin'])(
      'refuses a person or a team of another site (%s)',
      async (who) => {
        const task = await createTask();
        await as(who, http().post(`/api/tasks/${task.id}/users`))
          .send({ ids: [users.workerA, users.workerB] })
          .expect(400);
        await as(who, http().post(`/api/tasks/${task.id}/groups`))
          .send({ ids: [teamB] })
          .expect(400);
        expect(await assigneesOf(task.id)).toEqual([]);
        expect(
          await prisma.client.taskGroupAssignment.count({
            where: { taskId: task.id },
          }),
        ).toBe(0);
      },
    );

    it('accepts the people of the site and super administrators', async () => {
      const task = await createTask();
      await as('manager', http().post(`/api/tasks/${task.id}/users`))
        .send({ ids: [users.workerA, users.shared, users.admin] })
        .expect(201);
      await as('manager', http().post(`/api/tasks/${task.id}/groups`))
        .send({ ids: [teamA] })
        .expect(201);
    });

    it('leaves an assignment made before the rule, and accepts others next to it', async () => {
      const task = await createTask([users.workerB]);
      await as('manager', http().post(`/api/tasks/${task.id}/users`))
        .send({ ids: [users.workerB, users.workerA] })
        .expect(201);
      expect((await assigneesOf(task.id)).sort()).toEqual(
        [users.workerA, users.workerB].sort(),
      );
    });

    it('applies to a new task', async () => {
      const before = await prisma.client.task.count();
      await as('manager', http().post('/api/tasks'))
        .set('X-Site-Id', String(siteA))
        .send({
          name: 'New',
          description: 'New task',
          periodicity: 'daily',
          rrule: 'FREQ=DAILY',
          startDate: new Date(Date.now() + 86_400_000)
            .toISOString()
            .slice(0, 10),
          userIds: [users.workerB],
        })
        .expect((res) => {
          expect(res.body.error).toMatch(/this site/i);
        })
        .expect(400);
      expect(await prisma.client.task.count()).toBe(before);
    });
  });

  describe('delegating a task', () => {
    const period = {
      startAt: '2027-01-01T00:00:00.000Z',
      endAt: '2027-01-02T00:00:00.000Z',
    };

    it('refuses a target of another site', async () => {
      const task = await createTask();
      const url = `/api/tasks/${task.id}/delegations`;
      await as('manager', http().post(url))
        .send({ ...period, targetUserIds: [users.workerB] })
        .expect(400);
      await as('manager', http().post(url))
        .send({ ...period, targetGroupIds: [teamB] })
        .expect(400);
      const bulk = await as('manager', http().post('/api/delegations/bulk'))
        .send({ ...period, taskIds: [task.id], targetUserIds: [users.workerB] })
        .expect(201);
      expect(bulk.body.created).toEqual([]);
      expect(
        await prisma.client.taskDelegation.count({
          where: { taskId: task.id },
        }),
      ).toBe(0);
    });

    it('checks the targets added by a change, not those already there', async () => {
      const task = await createTask();
      const existing = await prisma.client.taskDelegation.create({
        data: {
          taskId: task.id,
          startAt: new Date(period.startAt),
          endAt: new Date(period.endAt),
          targetUsers: { create: { userId: users.workerB } },
        },
      });
      const url = `/api/tasks/${task.id}/delegations/${existing.id}`;
      await as('manager', http().patch(url))
        .send({ targetUserIds: [users.workerB, users.workerA] })
        .expect(200);
      await as('manager', http().patch(url))
        .send({ targetUserIds: [users.workerB, users.lentB] })
        .expect(400);
    });
  });

  it('refuses a new member of another site in a team', async () => {
    await as('admin', http().post(`/api/groups/${teamA}/members`))
      .send({ userIds: [users.workerB] })
      .expect(400);
    // Already a member: sending it again changes nothing.
    await as('admin', http().post(`/api/groups/${teamA}/members`))
      .send({ userIds: [users.lentB, users.workerA] })
      .expect(201);
  });

  describe('the directory', () => {
    const listed = async (who: string) =>
      (await as(who, http().get('/api/users')).expect(200)).body.map(
        (user: { id: number }) => user.id,
      ) as number[];

    it('gives a manager the people of their sites', async () => {
      const ids = await listed('manager');
      for (const key of ['manager', 'admin', 'workerA', 'shared', 'lentB']) {
        expect({ key, listed: ids.includes(users[key]) }).toEqual({
          key,
          listed: true,
        });
      }
      expect(ids).not.toContain(users.workerB);
      await as('manager', http().get(`/api/users/${users.workerB}`)).expect(
        404,
      );
      await as('manager', http().get(`/api/users/${users.workerA}`)).expect(
        200,
      );
    });

    it('gives a super administrator everyone', async () => {
      expect(await listed('admin')).toContain(users.workerB);
    });
  });
});
