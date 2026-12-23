/**
 * Runs the services that talk to Redis against a real server, so that a server
 * other than Redis (Garnet in the Windows install) is proven to behave the same.
 *
 *   TASKMASTER_REDIS_TEST_URL=redis://127.0.0.1:6379 npm run test:redis
 *
 * Only writes keys of its own; nothing is flushed.
 */
import Redis from 'ioredis';
import { AuthRateLimitGuard } from '../src/auth/guards/auth-rate-limit.guard';
import { GuestTicketService } from '../src/auth/guest-ticket.service';
import { RefreshTokenService } from '../src/auth/refresh-token.service';
import { BackupJobRunner } from '../src/backup/backup-job.runner';
import type { BackupOutcomeService } from '../src/backup/backup-outcome.service';
import type { BackupProcessor } from '../src/backup/backup.processor';
import { JobLockService } from '../src/scheduler/job-lock.service';

const url = process.env.TASKMASTER_REDIS_TEST_URL;
if (!url) throw new Error('TASKMASTER_REDIS_TEST_URL is required');

const run = Date.now();

describe(`Redis compatibility (${url.replace(/\/\/.*@/, '//***@')})`, () => {
  const redis = new Redis(url, { maxRetriesPerRequest: 3 });

  afterAll(async () => {
    await redis.quit();
  });

  it('answers the ioredis ready check and PING', async () => {
    await expect(redis.ping()).resolves.toBe('PONG');
    expect(redis.status).toBe('ready');
  });

  it('job lock: exclusive, released only by its owner (SET NX, Lua)', async () => {
    const locks = new JobLockService(redis);
    const name = `compat-${run}`;

    const token = await locks.acquireLock(name, 60);
    expect(token).toEqual(expect.any(String));
    await expect(locks.acquireLock(name, 60)).resolves.toBeNull();
    await locks.releaseLock(name, 'someone-else');
    await expect(locks.acquireLock(name, 60)).resolves.toBeNull();
    await locks.releaseLock(name, token!);
    await expect(locks.acquireLock(name, 60)).resolves.not.toBeNull();
  });

  it('SAML assertion seen once: SET with a lifetime in milliseconds, only if absent', async () => {
    const key = `compat:saml:${run}`;

    await expect(redis.set(key, '1', 'PX', 60_000, 'NX')).resolves.toBe('OK');
    await expect(redis.set(key, '2', 'PX', 60_000, 'NX')).resolves.toBeNull();
    const ttl = await redis.pttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it('sign-in rate limit: counts and expires atomically (Lua)', async () => {
    const guard = new AuthRateLimitGuard(redis, {} as never) as unknown as {
      atomicIncrement(key: string, window: number): Promise<number>;
    };
    const key = `compat:rate:${run}`;

    await expect(guard.atomicIncrement(key, 60)).resolves.toBe(1);
    await expect(guard.atomicIncrement(key, 600)).resolves.toBe(2);
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('guest ticket: works exactly once (MULTI)', async () => {
    const tickets = new GuestTicketService(redis, {} as never, {} as never);
    const { ticket } = await tickets.issue(run);

    const uses = await Promise.allSettled([
      tickets.consume(ticket),
      tickets.consume(ticket),
    ]);

    expect(uses.filter((u) => u.status === 'fulfilled')).toHaveLength(1);
  });

  it('refresh lock: one rotation at a time', async () => {
    const service = Object.assign(
      Object.create(RefreshTokenService.prototype),
      { redis },
    ) as {
      acquireRefreshLock(hash: string): Promise<boolean>;
      releaseRefreshLock(hash: string): Promise<void>;
    };
    const hash = `compat-${run}`;

    await expect(service.acquireRefreshLock(hash)).resolves.toBe(true);
    await expect(service.acquireRefreshLock(hash)).resolves.toBe(false);
    await service.releaseRefreshLock(hash);
    await expect(service.acquireRefreshLock(hash)).resolves.toBe(true);
    await service.releaseRefreshLock(hash);
  });

  const outcome = { report: jest.fn() } as unknown as BackupOutcomeService;

  it('backup job: status is stored, expires, and survives a new runner', async () => {
    const processor = {
      process: jest.fn().mockResolvedValue({ filename: 'é😀.enc' }),
    } as unknown as BackupProcessor;
    const jobs = new BackupJobRunner(redis, processor, outcome);

    const id = await jobs.add('create', { type: 'DB' });
    await jobs.onModuleDestroy().catch(() => undefined);
    const record = await new BackupJobRunner(redis, processor, outcome).get(id);

    expect(record?.jobId).toBe(id);
    expect(['completed', 'failed']).toContain(record?.state);
    expect(await redis.ttl(`backup:job:${id}`)).toBeGreaterThan(0);
  });

  it('backup job: completes with its result', async () => {
    const jobs = new BackupJobRunner(
      redis,
      {
        process: jest.fn().mockResolvedValue({ filename: 'é😀.enc' }),
      } as unknown as BackupProcessor,
      outcome,
    );

    const id = await jobs.add('create', { type: 'DB' });
    let record = await jobs.get(id);
    for (let i = 0; i < 50 && record?.state !== 'completed'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      record = await jobs.get(id);
    }

    expect(record).toMatchObject({
      state: 'completed',
      result: { filename: 'é😀.enc' },
    });
    await jobs.onModuleDestroy();
  });
});
