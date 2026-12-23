import {
  CallHandler,
  ConflictException,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Request, Response } from 'express';
import Redis from 'ioredis';
import { from, Observable, of, throwError } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { REDIS_CLIENT } from '../redis/redis.module';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);
  private readonly TTL = 86400; // 24 hours

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  private async tolerant(command: Promise<unknown>): Promise<void> {
    try {
      await command;
    } catch (error: unknown) {
      this.logger.warn(
        `Idempotency key not saved: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<any>> {
    const httpContext = context.switchToHttp();
    const req = httpContext.getRequest<Request>();
    const res = httpContext.getResponse<Response>();
    const idempotencyKey = req.headers['x-idempotency-key'] as string;

    if (!idempotencyKey) {
      return next.handle();
    }

    // Scope the key: userId + method + path + clientKey
    const user = (req as any).user;
    const userId = user ? user.sub || user.id : 'anon';
    // We hash the key or use it directly? keys are strings.
    const redisKey = `idempotency:${userId}:${req.method}:${req.path}:${idempotencyKey}`;

    // Claimed in one step: of two identical requests, only one finds the key free.
    const claimed = await this.redis.set(
      redisKey,
      JSON.stringify({ status: 'PENDING' }),
      'EX',
      this.TTL,
      'NX',
    );
    const cached = claimed === null ? await this.redis.get(redisKey) : null;

    if (cached) {
      const data = JSON.parse(cached);
      if (data.status === 'PENDING') {
        this.logger.warn(`Idempotency conflict for key: ${redisKey}`);
        throw new ConflictException(
          'Request with this Idempotency-Key is currently processing',
        );
      }
      if (data.status === 'COMPLETED') {
        this.logger.log(`Idempotency hit for key: ${redisKey}`);
        res.setHeader('X-Idempotency-Hit', 'true');
        return of(data.response);
      }
    }

    return next.handle().pipe(
      catchError((err) => {
        this.logger.error(
          `Processing failed for key: ${redisKey}, clearing idempotency.`,
        );
        // Clean up key on error so it can be retried
        return from(this.tolerant(this.redis.del(redisKey))).pipe(
          switchMap(() => throwError(() => err)),
        );
      }),
      // Saved before the answer leaves. The work is done: Redis going down now must not
      // turn it into an error, which would have it done a second time.
      switchMap((response) =>
        from(
          this.tolerant(
            this.redis.set(
              redisKey,
              JSON.stringify({ status: 'COMPLETED', response }),
              'EX',
              this.TTL,
            ),
          ),
        ).pipe(map(() => response)),
      ),
    );
  }
}
