import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { cookieNamed, createE2eApp, loginCookies } from './helpers/e2e-app';

/**
 * "A task entrusted to me" (assigned, through a team, or delegated) is one rule, and
 * the teams are those of the database, not those the token was issued with.
 */
describe('Tasks entrusted to a person (E2E)', () => {
  const PASSWORD = 'Entrusted-Passw0rd!';
  let app: INestApplication;
  let prisma: PrismaService;
  let cookie: string;
  let userId: number;
  let groupId: number;
  let taskId: number;

  const get = (url: string) =>
    request(app.getHttpServer()).get(url).set('Cookie', cookie);

  /** What the board and the day's counters show to the account. */
  const seen = async () => {
    const day = new Date().toISOString().slice(0, 10);
    const board = await get(
      `/api/tasks/board?startDate=${day}&endDate=${day}`,
    ).expect(200);
    const stats = await get('/api/dashboard/stats').expect(200);
    return {
      board: JSON.stringify(board.body).includes('Entrusted to a team'),
      counted: stats.body.failed as number,
    };
  };

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const db = prisma.client;
    const tag = Date.now().toString(36);
    const site = await db.site.create({
      data: { code: `E${tag}`.toUpperCase(), name: 'Entrusted' },
    });
    const username = `member-${tag}`;
    userId = (
      await db.user.create({
        data: {
          username,
          passwordHash: await bcrypt.hash(PASSWORD, 10),
          role: 'USER',
          sites: { create: { siteId: site.id, isDefault: true } },
        },
      })
    ).id;
    groupId = (
      await db.group.create({ data: { name: `team-${tag}`, siteId: site.id } })
    ).id;
    taskId = (
      await db.task.create({
        data: {
          name: 'Entrusted to a team',
          description: 'x',
          periodicity: 'daily',
          rrule: 'FREQ=DAILY',
          startDate: new Date('2026-01-01'),
          skipWeekends: false,
          skipHolidays: false,
          siteId: site.id,
          groupAssignments: { create: { groupId } },
          statuses: {
            create: {
              instanceDate: new Date(new Date().toISOString().slice(0, 10)),
              status: 'FAILED',
            },
          },
        },
      })
    ).id;
    // Signed in before joining the team: the token carries no team.
    cookie = cookieNamed(
      await loginCookies(app, username, PASSWORD),
      'access_token',
    )!;
  }, 60_000);

  afterAll(async () => {
    await prisma?.client.task.update({
      where: { id: taskId },
      data: { deletedAt: new Date() },
    });
    await app?.close();
  });

  it('follows the teams of the database, for the board and the counters', async () => {
    expect(await seen()).toEqual({ board: false, counted: 0 });

    await prisma.client.userGroupMembership.create({
      data: { userId, groupId },
    });
    expect(await seen()).toEqual({ board: true, counted: 1 });

    await prisma.client.userGroupMembership.deleteMany({
      where: { userId, groupId },
    });
    expect(await seen()).toEqual({ board: false, counted: 0 });
  });
});
