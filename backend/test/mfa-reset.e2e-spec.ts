import { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  cookieNamed,
  createE2eApp,
  loginCookies,
  TRUSTED_ORIGIN,
} from './helpers/e2e-app';

/** Who may remove the second factor of an account, on a real database. */
describe('MFA reset by an administrator (E2E)', () => {
  const PASSWORD = 'Reset-Passw0rd!';
  let app: INestApplication;
  let prisma: PrismaService;
  const users: Record<string, number> = {};
  const cookies: Record<string, string> = {};
  let ownerRefresh: string;
  let apiKey: string;

  const http = () => request(app.getHttpServer());
  const reset = (id: number) => http().post(`/api/users/${id}/reset-mfa`);
  const owner = () =>
    prisma.client.user.findUniqueOrThrow({ where: { id: users.owner } });

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tag = Date.now().toString(36);
    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const site = await prisma.client.site.create({
      data: { code: `MFA${tag}`.toUpperCase(), name: 'MFA reset' },
    });

    for (const [key, role] of [
      ['admin', 'SUPER_ADMIN'],
      ['manager', 'MANAGER'],
      ['owner', 'USER'],
    ] as const) {
      const username = `${key}-${tag}`;
      users[key] = (
        await prisma.client.user.create({
          // One site for all: a manager only lists the people of their sites.
          data: {
            username,
            passwordHash,
            role,
            sites: { create: { siteId: site.id, isDefault: true } },
          },
        })
      ).id;
      const signedIn = await loginCookies(app, username, PASSWORD);
      cookies[key] = cookieNamed(signedIn, 'access_token')!;
      if (key === 'owner')
        ownerRefresh = cookieNamed(signedIn, 'refresh_token')!;
    }
    // Enrolled after signing in: the sign-in would ask for a code.
    await prisma.client.user.update({
      where: { id: users.owner },
      data: { mfaEnabled: true, mfaSecretEncrypted: 'unused' },
    });

    const created = await http()
      .post('/api/auth/api-keys')
      .set('Cookie', cookies.admin)
      .send({
        name: `mfa-reset-${tag}`,
        scopes: ['task:read'],
        siteIds: [site.id],
      })
      .expect(201);
    apiKey = created.body.apiKey;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it('refuses a manager, the owner and an API key', async () => {
    await reset(users.owner).set('Cookie', cookies.manager).expect(403);
    await reset(users.owner).set('Cookie', cookies.owner).expect(403);
    await reset(users.owner).set('X-API-Key', apiKey).expect(401);
    await reset(users.owner).expect(401);

    expect((await owner()).mfaEnabled).toBe(true);
  });

  it('shows who uses MFA to super administrators only', async () => {
    const mfaOf = async (who: string) =>
      (
        await http().get('/api/users').set('Cookie', cookies[who]).expect(200)
      ).body.find((u: { id: number }) => u.id === users.owner).mfaEnabled;

    expect(await mfaOf('admin')).toBe(true);
    expect(await mfaOf('manager')).toBeUndefined();
  });

  it('lets a super administrator reset it, and ends the sessions of the account', async () => {
    await reset(users.owner).set('Cookie', cookies.admin).expect(200);

    const account = await owner();
    expect(account.mfaEnabled).toBe(false);
    expect(account.mfaSecretEncrypted).toBeNull();
    // The access token in hand expires within 15 minutes; it cannot be renewed.
    const renewal = await http()
      .post('/api/auth/refresh')
      .set('Origin', TRUSTED_ORIGIN)
      .set('Cookie', ownerRefresh);
    // 409 during the short window meant for two tabs renewing at once, 401 after.
    expect([401, 409]).toContain(renewal.status);
    expect(
      await prisma.client.refreshToken.count({
        where: { userId: users.owner, revokedAt: null },
      }),
    ).toBe(0);
  });
});
