import { Logger } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { IdempotencyInterceptor } from './idempotency.interceptor';

describe('IdempotencyInterceptor', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  const context = {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { 'x-idempotency-key': 'k' },
        user: { sub: 1 },
        method: 'POST',
        path: '/tasks',
      }),
      getResponse: () => ({ setHeader: jest.fn() }),
    }),
  } as never;
  const down = () => Promise.reject(new Error('Redis is down'));

  const run = async (
    redis: { get: jest.Mock; set: jest.Mock; del: jest.Mock },
    handle: jest.Mock,
  ) =>
    firstValueFrom(
      await new IdempotencyInterceptor(redis as never).intercept(context, {
        handle,
      }),
    );

  it('answers with the result when Redis goes down once the work is done', async () => {
    const redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValueOnce('OK').mockImplementation(down),
      del: jest.fn().mockImplementation(down),
    };
    const handle = jest.fn(() => of({ id: 7 }));

    await expect(run(redis, handle)).resolves.toEqual({ id: 7 });
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('gives the reason of the failure, not the one of Redis', async () => {
    const redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockImplementation(down),
    };
    const handle = jest.fn(() => throwError(() => new Error('Name taken')));

    await expect(run(redis, handle)).rejects.toThrow('Name taken');
  });

  it('forgets a request that failed, so that it can be sent again', async () => {
    const redis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
    };
    const handle = jest.fn(() => throwError(() => new Error('Name taken')));

    await expect(run(redis, handle)).rejects.toThrow('Name taken');
    expect(redis.del).toHaveBeenCalledWith('idempotency:1:POST:/tasks:k');
    expect(redis.set).toHaveBeenCalledTimes(1);
  });
});
