import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { existsSync } from 'fs';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { getEvidenceStorageDir } from '../src/config/app-paths';
import { PrismaService } from '../src/prisma/prisma.service';
import { cookieNamed, createE2eApp, loginCookies } from './helpers/e2e-app';

/** A task deleted for good takes its proof photos off the disk with it. */
describe('Permanent deletion of a task (E2E)', () => {
  const PASSWORD = 'Removal-Passw0rd!';
  const previousDataDir = process.env.TASKMASTER_DATA_DIR;

  let app: INestApplication;
  let prisma: PrismaService;
  let dataDir: string;
  let cookie: string;
  let userId: number;
  let siteId: number;

  const createTask = async (deletedDaysAgo: number) => {
    const task = await prisma.client.task.create({
      data: {
        name: 'Removed',
        description: 'Removed',
        periodicity: 'daily',
        rrule: 'FREQ=DAILY',
        startDate: new Date('2026-01-01'),
        siteId,
        deletedAt: new Date(Date.now() - deletedDaysAgo * 86_400_000),
      },
    });
    const id = randomUUID();
    await writeFile(join(getEvidenceStorageDir(), id), 'photo');
    await prisma.client.taskEvidence.create({
      data: {
        id,
        taskId: task.id,
        instanceDate: new Date('2026-01-02'),
        uploaderId: userId,
        mimeType: 'image/png',
        size: 5,
      },
    });
    return { id: task.id, photo: join(getEvidenceStorageDir(), id) };
  };
  const remove = (taskId: number) =>
    request(app.getHttpServer())
      .delete(`/api/tasks/${taskId}/permanent`)
      .set('Cookie', cookie);

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'taskmaster-removal-'));
    process.env.TASKMASTER_DATA_DIR = dataDir;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tag = Date.now().toString(36).toUpperCase();
    siteId = (
      await prisma.client.site.create({
        data: { code: `RM${tag}`, name: 'Removal' },
      })
    ).id;
    const username = `rm-${tag}`.toLowerCase();
    userId = (
      await prisma.client.user.create({
        data: {
          username,
          passwordHash: await bcrypt.hash(PASSWORD, 10),
          role: 'SUPER_ADMIN',
        },
      })
    ).id;
    cookie = cookieNamed(
      await loginCookies(app, username, PASSWORD),
      'access_token',
    )!;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (previousDataDir === undefined) delete process.env.TASKMASTER_DATA_DIR;
    else process.env.TASKMASTER_DATA_DIR = previousDataDir;
    await rm(dataDir, { recursive: true, force: true });
  });

  it('removes the photos of the task, and only those', async () => {
    const gone = await createTask(31);
    const kept = await createTask(31);

    await remove(gone.id).expect(200);

    expect(existsSync(gone.photo)).toBe(false);
    expect(existsSync(kept.photo)).toBe(true);
  });

  it('keeps the photos of a task that cannot be removed yet', async () => {
    const recent = await createTask(2);
    await remove(recent.id).expect(400);
    expect(existsSync(recent.photo)).toBe(true);
  });
});
