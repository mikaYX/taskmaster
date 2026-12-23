import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';

/**
 * Requests per minute, per address and per route. Colleagues behind the same connection
 * share one address, and the board or the bell are read again by themselves on every
 * screen: reading gets a wider limit. The sign-in routes have their own, much lower.
 */
const READS_PER_MINUTE = 600;
const WRITES_PER_MINUTE = 60;

export const REQUEST_LIMIT: ThrottlerOptions = {
  ttl: 60_000,
  limit: (context: ExecutionContext) =>
    context.switchToHttp().getRequest<{ method?: string }>().method === 'GET'
      ? READS_PER_MINUTE
      : WRITES_PER_MINUTE,
};
