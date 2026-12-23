import { Injectable, Inject, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import type { JobExecutionResult } from './scheduler.interface';
import { REDIS_CLIENT } from '../common/redis/redis.module';

@Injectable()
export class JobLockService {
  private readonly logger = new Logger(JobLockService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /**
   * Acquire a lock for a job execution to prevent overlaps.
   * Lock expires automatically after ttlSeconds.
   */
  async acquireLock(
    jobName: string,
    ttlSeconds: number = 300,
  ): Promise<string | null> {
    const key = `scheduler:lock:${jobName}`;
    const token = randomUUID();
    const result = await this.redis.set(key, token, 'EX', ttlSeconds, 'NX');
    return result === 'OK' ? token : null;
  }

  /**
   * Release the lock for a job.
   */
  async releaseLock(jobName: string, token: string): Promise<void> {
    const key = `scheduler:lock:${jobName}`;
    await this.redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      key,
      token,
    );
  }

  /**
   * The work is done, whatever happens to its lock: Redis going down at that moment must
   * not report the job as failed, nor keep it locked once Redis is back.
   */
  private async releaseWhenPossible(
    jobName: string,
    token: string,
  ): Promise<void> {
    try {
      await this.releaseLock(jobName, token);
      this.logger.log(`[${jobName}] Lock released.`);
    } catch (error: unknown) {
      this.logger.warn(
        `[${jobName}] Lock not released yet: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Only ever deletes its own token, so it is safe however late it happens.
      this.redis.once('ready', () => {
        this.releaseLock(jobName, token).catch(() => undefined);
      });
    }
  }

  /**
   * Wrap job execution with a distributed lock and idempotence mechanism.
   */
  async withLock(
    jobName: string,
    executeFn: () => Promise<void> | void,
    ttlSeconds: number = 300,
  ): Promise<JobExecutionResult> {
    const locked = await this.acquireLock(jobName, ttlSeconds);
    if (!locked) {
      this.logger.warn(
        `[${jobName}] Execution skipped: Job is already running (locked)`,
      );
      return {
        success: false,
        status: 'locked',
        message: 'Job is already running',
      };
    }

    try {
      this.logger.log(`[${jobName}] Lock acquired. Starting execution...`);
      await executeFn();
      return {
        success: true,
        status: 'success',
        message: 'Job executed successfully',
      };
    } catch (err: any) {
      this.logger.error(
        `[${jobName}] Execution failed: ${err.message}`,
        err.stack,
      );
      return {
        success: false,
        status: 'failed',
        error: err.message,
        message: `Execution failed: ${err.message}`,
      };
    } finally {
      await this.releaseWhenPossible(jobName, locked);
    }
  }
}
