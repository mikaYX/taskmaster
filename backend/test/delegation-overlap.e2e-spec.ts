import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { cookieNamed, createE2eApp, loginCookies } from './helpers/e2e-app';

/** A task is delegated once at a time: a new period cannot cover one already planned. */
describe('Delegation periods (E2E)', () => {
  const PASSWORD = 'Delegation-Passw0rd!';

  let app: INestApplication;
  let prisma: PrismaService;
  let siteId: number;
  let worker: number;
  let cookie: string;

  const http = () => request(app.getHttpServer());
  const at = (day: number) =>
    `2027-03-${String(day).padStart(2, '0')}T08:00:00.000Z`;
  const delegate = (taskId: number, from: number, to: number) =>
    http()
      .post(`/api/tasks/${taskId}/delegations`)
      .set('Cookie', cookie)
      .send({ startAt: at(from), endAt: at(to), targetUserIds: [worker] });
  const change = (taskId: number, id: number, body: object) =>
    http()
      .patch(`/api/tasks/${taskId}/delegations/${id}`)
      .set('Cookie', cookie)
      .send(body);
  const count = (taskId: number) =>
    prisma.client.taskDelegation.count({ where: { taskId } });
  const createTask = async () =>
    (
      await prisma.client.task.create({
        data: {
          name: 'Delegated',
          description: 'Delegated',
          periodicity: 'daily',
          rrule: 'FREQ=DAILY',
          startDate: new Date('2027-01-01'),
          siteId,
        },
      })
    ).id;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tag = Date.now().toString(36).toUpperCase();
    siteId = (
      await prisma.client.site.create({
        data: { code: `DG${tag}`, name: 'Delegations' },
      })
    ).id;
    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const account = async (username: string, role: 'SUPER_ADMIN' | 'USER') =>
      (
        await prisma.client.user.create({
          data: {
            username,
            passwordHash,
            role,
            sites: { create: { siteId, isDefault: true } },
          },
        })
      ).id;
    await account(`dg-admin-${tag}`.toLowerCase(), 'SUPER_ADMIN');
    worker = await account(`dg-worker-${tag}`.toLowerCase(), 'USER');
    cookie = cookieNamed(
      await loginCookies(app, `dg-admin-${tag}`.toLowerCase(), PASSWORD),
      'access_token',
    )!;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('refuses a period that covers one already planned, and accepts the next one', async () => {
    const task = await createTask();
    await delegate(task, 1, 10).expect(201);
    await delegate(task, 5, 15).expect(409);
    await delegate(task, 1, 10).expect(409);
    await delegate(task, 10, 12).expect(201);
    expect(await count(task)).toBe(2);
  });

  it('keeps one of two delegations created at the same moment', async () => {
    const task = await createTask();
    const answers = await Promise.all(
      [1, 2, 3, 4].map(() => delegate(task, 1, 10)),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([
      201, 409, 409, 409,
    ]);
    expect(await count(task)).toBe(1);
  });

  it('checks a change of dates against the other delegations only', async () => {
    const task = await createTask();
    const first = await delegate(task, 1, 10).expect(201);
    const second = await delegate(task, 12, 14).expect(201);
    await change(task, second.body.id, { startAt: at(5) }).expect(409);
    await change(task, first.body.id, { endAt: at(11) }).expect(200);
  });

  it('lets delegations that already overlap be changed or removed', async () => {
    const task = await createTask();
    const planned = () =>
      prisma.client.taskDelegation.create({
        data: {
          taskId: task,
          startAt: new Date(at(1)),
          endAt: new Date(at(10)),
          targetUsers: { create: { userId: worker } },
        },
      });
    const first = await planned();
    await planned();
    await change(task, first.id, {
      reason: 'Leave',
      startAt: at(1),
      endAt: at(10),
    }).expect(200);
    await http()
      .delete(`/api/tasks/${task}/delegations/${first.id}`)
      .set('Cookie', cookie)
      .expect(200);
  });

  it('reports the tasks of a bulk delegation that are already covered', async () => {
    const covered = await createTask();
    const free = await createTask();
    await delegate(covered, 1, 10).expect(201);
    const bulk = await http()
      .post('/api/delegations/bulk')
      .set('Cookie', cookie)
      .send({
        taskIds: [covered, free],
        startAt: at(2),
        endAt: at(4),
        targetUserIds: [worker],
      })
      .expect(201);
    expect(
      (bulk.body.created as { taskId: number }[]).map((row) => row.taskId),
    ).toEqual([free]);
    expect(
      (bulk.body.failed as { taskId: number; code?: string }[]).map((row) => [
        row.taskId,
        row.code,
      ]),
    ).toEqual([[covered, 'OVERLAP']]);
  });
});
