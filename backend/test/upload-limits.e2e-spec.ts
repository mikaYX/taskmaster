import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
// The application first: see todo-shutdown.e2e-spec.ts.
import { cookieNamed, createE2eApp, loginCookies } from './helpers/e2e-app';
import { PrismaService } from '../src/prisma/prisma.service';

/** An image too large for the branding is cut off while it arrives, not after. */
describe('Branding upload limits (E2E)', () => {
  const PASSWORD = 'Upload-Passw0rd!';
  let app: INestApplication;
  let cookie: string;

  beforeAll(async () => {
    app = await createE2eApp();
    const username = `up-${Date.now().toString(36)}`;
    await app.get(PrismaService).client.user.create({
      data: {
        username,
        passwordHash: await bcrypt.hash(PASSWORD, 10),
        role: 'SUPER_ADMIN',
      },
    });
    cookie = cookieNamed(
      await loginCookies(app, username, PASSWORD),
      'access_token',
    )!;
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['upload-logo', 5],
    ['upload-logo-dark', 5],
    ['upload-favicon', 5],
    ['upload-wallpaper', 10],
  ])('%s takes %d MB at most', async (route, megabytes) => {
    const res = await request(app.getHttpServer())
      .post(`/api/settings/${route}`)
      .set('Cookie', cookie)
      .attach('file', Buffer.alloc(megabytes * 1024 * 1024 + 1), {
        filename: 'too-large.png',
        contentType: 'image/png',
      });

    expect(res.status).toBe(413);
  });
});
