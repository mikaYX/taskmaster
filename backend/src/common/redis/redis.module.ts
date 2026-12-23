import {
  Module,
  Global,
  OnApplicationShutdown,
  Inject,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis, { type RedisOptions } from 'ioredis';

export const REDIS_CLIENT = 'REDIS_CLIENT';

const logger = new Logger('RedisModule');

/**
 * Redis only speeds things up or guards them: a request must not wait for one that is
 * down. A command is given up after three failed connections, about 1.5 s, instead of the
 * 77 s of the default options. The connection itself is attempted for ever.
 */
export const REDIS_OPTIONS = {
  connectTimeout: 2_000,
  retryStrategy: () => 500,
  maxRetriesPerRequest: 2,
} satisfies RedisOptions;

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      useFactory: (configService: ConfigService) => {
        const redisUrl = configService.get<string>(
          'REDIS_URL',
          'redis://redis:6379',
        );
        const redis = new Redis(redisUrl, REDIS_OPTIONS);

        // While Redis is down every reconnection attempt emits the same error: log it once.
        let lastError: string | undefined;
        redis.on('error', (err: Error) => {
          if (err.message === lastError) return;
          lastError = err.message;
          logger.error(`Redis connection error: ${err.message}`);
        });
        redis.on('ready', () => {
          if (lastError) logger.log('Redis connection restored');
          lastError = undefined;
        });

        return redis;
      },
      inject: [ConfigService],
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redisClient: Redis) {}

  // After every onModuleDestroy: a backup job finishing during the shutdown
  // still has its status to save.
  async onApplicationShutdown() {
    // QUIT is queued until Redis comes back: do not wait for a server that is down.
    if (this.redisClient.status !== 'ready') {
      this.redisClient.disconnect();
      return;
    }
    await this.redisClient.quit();
  }
}
