import { NotFoundException } from '@nestjs/common';
import { BackupJobRunner, MAX_ATTEMPTS } from './backup-job.runner';
import type { BackupOutcomeService } from './backup-outcome.service';
import type { BackupProcessor, BackupJob } from './backup.processor';
import { BackupService } from './backup.service';

class FakeRedis {
  readonly store = new Map<string, string>();
  get = jest.fn(async (key: string) => this.store.get(key) ?? null);
  set = jest.fn(async (key: string, value: string) => {
    this.store.set(key, value);
    return 'OK';
  });
}

const deferred = () => {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

const flush = () => jest.advanceTimersByTimeAsync(0);

describe('BackupJobRunner', () => {
  let redis: FakeRedis;
  let process: jest.Mock<Promise<unknown>, [BackupJob]>;
  let report: jest.Mock;
  const runner = () =>
    new BackupJobRunner(
      redis as never,
      { process } as unknown as BackupProcessor,
      { report } as unknown as BackupOutcomeService,
    );

  beforeEach(() => {
    jest.useFakeTimers();
    redis = new FakeRedis();
    process = jest.fn();
    report = jest.fn();
  });

  afterEach(() => jest.useRealTimers());

  it('goes from queued to completed and keeps the result', async () => {
    const work = deferred();
    process.mockReturnValue(work.promise);
    const jobs = runner();

    const id = await jobs.add('create', { type: 'DB' });
    await flush();
    expect((await jobs.get(id))?.state).toBe('active');

    work.resolve({ filename: 'a.enc' });
    await flush();
    const done = await jobs.get(id);
    expect(done).toMatchObject({
      jobId: id,
      state: 'completed',
      progress: 0,
      result: { filename: 'a.enc' },
    });
    expect(done?.finishedAt).toEqual(expect.any(Number));
    expect(done).not.toHaveProperty('owner');
  });

  it('runs one job at a time, in order', async () => {
    const first = deferred();
    process.mockReturnValueOnce(first.promise).mockResolvedValue({});
    const jobs = runner();

    const a = await jobs.add('create', {});
    const b = await jobs.add('restore', {});
    await flush();
    expect(process).toHaveBeenCalledTimes(1);
    expect((await jobs.get(b))?.state).toBe('waiting');

    first.resolve({});
    await flush();
    expect(process.mock.calls.map(([job]) => job.id)).toEqual([a, b]);
  });

  it('retries with a growing delay, then reports the error', async () => {
    process.mockRejectedValue(new Error('pg_dump failed'));
    const jobs = runner();

    const id = await jobs.add('create', {});
    await flush();
    expect((await jobs.get(id))?.state).toBe('delayed');
    await jest.advanceTimersByTimeAsync(1_000);
    expect(process).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(2_000);

    expect(process).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(await jobs.get(id)).toMatchObject({
      state: 'failed',
      error: 'pg_dump failed',
    });
  });

  it('reports the end of a job once, not each attempt', async () => {
    process.mockRejectedValue(new Error('pg_dump failed'));
    const jobs = runner();

    await jobs.add('create', { type: 'FULL', scheduled: true });
    await jest.advanceTimersByTimeAsync(1_000);
    expect(report).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(2_000);

    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith({
      name: 'create',
      data: { type: 'FULL', scheduled: true },
      result: undefined,
      error: 'pg_dump failed',
    });
  });

  it('reports a success after a retry without the earlier error', async () => {
    process
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue({ filename: 'a.enc' });

    await runner().add('create', {});
    await jest.advanceTimersByTimeAsync(1_000);

    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        result: { filename: 'a.enc' },
        error: undefined,
      }),
    );
  });

  it('tries a restore only once and keeps its real error', async () => {
    process.mockRejectedValue(new Error('Invalid key'));
    const jobs = runner();

    const id = await jobs.add('restore', {});
    await jest.advanceTimersByTimeAsync(10_000);

    expect(process).toHaveBeenCalledTimes(1);
    expect(await jobs.get(id)).toMatchObject({
      state: 'failed',
      error: 'Invalid key',
    });
  });

  it('forgets the error of an attempt that was retried successfully', async () => {
    process.mockRejectedValueOnce(new Error('busy')).mockResolvedValue({});
    const jobs = runner();

    const id = await jobs.add('create', {});
    await jest.advanceTimersByTimeAsync(1_000);

    const record = await jobs.get(id);
    expect(record?.state).toBe('completed');
    expect(record?.error).toBeUndefined();
  });

  it('never writes the job input to Redis', async () => {
    process.mockResolvedValue({});
    const jobs = runner();

    await jobs.add('restore', { options: { decryptionKey: 'top-secret' } });
    await flush();

    expect([...redis.store.values()].join()).not.toContain('top-secret');
  });

  it('fails the waiting jobs on shutdown and lets the current one finish', async () => {
    const work = deferred();
    process.mockReturnValue(work.promise);
    const jobs = runner();
    const running = await jobs.add('create', {});
    const waiting = await jobs.add('create', {});
    await flush();

    const shutdown = jobs.onModuleDestroy();
    await flush();
    expect((await jobs.get(waiting))?.state).toBe('failed');
    work.resolve({});
    await shutdown;

    expect((await jobs.get(running))?.state).toBe('completed');
    expect(process).toHaveBeenCalledTimes(1);
    await expect(jobs.add('create', {})).rejects.toThrow('shutting down');
  });

  it('reports a job left behind by a dead process as failed', async () => {
    process.mockReturnValue(deferred().promise);
    const id = await runner().add('create', {});
    await flush();

    // The process dies: its heartbeat key expires.
    for (const key of redis.store.keys()) {
      if (key.startsWith('backup:runner:')) redis.store.delete(key);
    }

    expect(await runner().get(id)).toMatchObject({
      state: 'failed',
      error: 'Interrupted by a server restart',
    });
  });

  it('keeps working when a status cannot be saved', async () => {
    process.mockResolvedValue({});
    const jobs = runner();
    redis.set
      .mockImplementationOnce(async () => 'OK') // heartbeat
      .mockImplementationOnce(async () => 'OK') // waiting
      .mockRejectedValue(new Error('connection lost'));

    await jobs.add('create', {});
    await flush();

    expect(process).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for an unknown job', async () => {
    const service = new BackupService(runner(), {} as never);

    await expect(service.getJobStatus('nope')).rejects.toThrow(
      NotFoundException,
    );
  });
});
