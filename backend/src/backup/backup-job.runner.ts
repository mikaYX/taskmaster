import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../common/redis/redis.module';
import { BackupOutcomeService } from './backup-outcome.service';
import { BackupProcessor, type BackupJobName } from './backup.processor';

export type BackupJobState =
  'waiting' | 'active' | 'delayed' | 'completed' | 'failed';

/** What the status endpoint returns, and what is stored in Redis. */
export interface BackupJobRecord {
  jobId: string;
  state: BackupJobState;
  progress: number;
  result?: unknown;
  error?: string;
  createdAt: number;
  processedAt?: number;
  finishedAt?: number;
}

type StoredJob = BackupJobRecord & { owner: string };

export const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 1_000;
const JOB_TTL_SECONDS = 7 * 24 * 3600;
const HEARTBEAT_TTL_SECONDS = 60;
const HEARTBEAT_EVERY_MS = 15_000;
const INTERRUPTED = 'Interrupted by a server restart';

const jobKey = (id: string) => `backup:job:${id}`;
const ownerKey = (owner: string) => `backup:runner:${owner}`;

/**
 * Runs backup jobs in the background, one at a time, so that a restore never
 * overlaps a backup. Only the job status goes to Redis, using plain GET/SET:
 * no Streams, so Garnet works as well as Redis. The job input (which can hold a
 * decryption key) never leaves memory.
 */
@Injectable()
export class BackupJobRunner implements OnModuleDestroy {
  private readonly logger = new Logger(BackupJobRunner.name);
  private readonly instanceId = randomUUID();
  private readonly pending = new Map<string, StoredJob>();
  private tail: Promise<void> = Promise.resolve();
  private heartbeat?: NodeJS.Timeout;
  private stopping = false;
  private running?: string;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly processor: BackupProcessor,
    private readonly outcome: BackupOutcomeService,
  ) {}

  /** Records the job and returns its id; the work starts after the previous ones. */
  async add(name: BackupJobName, data: unknown): Promise<string> {
    if (this.stopping) throw new Error('The server is shutting down');

    await this.beat();
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => {
        this.beat().catch((error) => this.warn('heartbeat', error));
      }, HEARTBEAT_EVERY_MS);
      this.heartbeat.unref();
    }

    const job: StoredJob = {
      jobId: randomUUID(),
      owner: this.instanceId,
      state: 'waiting',
      progress: 0,
      createdAt: Date.now(),
    };
    await this.write(job);
    this.pending.set(job.jobId, job);
    this.tail = this.tail.then(() => this.run(job, name, data));
    return job.jobId;
  }

  async get(jobId: string): Promise<BackupJobRecord | null> {
    const raw = await this.redis.get(jobKey(jobId));
    if (!raw) return null;
    const { owner, ...record } = JSON.parse(raw) as StoredJob;
    const finished = record.state === 'completed' || record.state === 'failed';
    // A job left unfinished by a dead process would otherwise be polled forever.
    if (!finished && !(await this.redis.get(ownerKey(owner)))) {
      return { ...record, state: 'failed', error: INTERRUPTED };
    }
    return record;
  }

  /** Lets the current job finish, and fails the ones that have not started. */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    for (const job of this.pending.values()) {
      if (job.jobId === this.running) continue;
      job.state = 'failed';
      job.error = INTERRUPTED;
      job.finishedAt = Date.now();
      await this.save(job);
    }
    await this.tail;
    clearInterval(this.heartbeat);
  }

  private async run(
    job: StoredJob,
    name: BackupJobName,
    data: unknown,
  ): Promise<void> {
    if (this.stopping) {
      this.pending.delete(job.jobId);
      return;
    }
    this.running = job.jobId;
    job.processedAt = Date.now();
    // A restore is destructive and consumes its uploaded file: a second attempt
    // would be unsafe and would hide the reason of the first failure.
    const attempts = name === 'restore' ? 1 : MAX_ATTEMPTS;

    for (let attempt = 1; ; attempt++) {
      job.state = 'active';
      await this.save(job);
      try {
        job.result = await this.processor.process({
          id: job.jobId,
          name,
          data,
        });
        job.state = 'completed';
        break;
      } catch (error) {
        job.error = error instanceof Error ? error.message : String(error);
        if (attempt >= attempts || this.stopping) {
          job.state = 'failed';
          break;
        }
        job.state = 'delayed';
        await this.save(job);
        await new Promise((resolve) =>
          setTimeout(resolve, RETRY_BASE_DELAY_MS * 2 ** (attempt - 1)),
        );
      }
    }

    if (job.state === 'completed') delete job.error;
    await this.outcome.report({
      name,
      data,
      result: job.result,
      error: job.error,
    });
    job.finishedAt = Date.now();
    await this.save(job);
    this.pending.delete(job.jobId);
    this.running = undefined;
  }

  private async beat(): Promise<void> {
    await this.redis.set(
      ownerKey(this.instanceId),
      '1',
      'EX',
      HEARTBEAT_TTL_SECONDS,
    );
  }

  private async write(job: StoredJob): Promise<void> {
    await this.redis.set(
      jobKey(job.jobId),
      JSON.stringify(job),
      'EX',
      JOB_TTL_SECONDS,
    );
  }

  /** A status that cannot be saved must not abort a running backup. */
  private async save(job: StoredJob): Promise<void> {
    try {
      await this.write(job);
    } catch (error) {
      this.warn(`status of job ${job.jobId}`, error);
    }
  }

  private warn(what: string, error: unknown): void {
    this.logger.warn(
      `Could not save ${what}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
