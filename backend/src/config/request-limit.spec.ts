import { Controller, Get, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { REQUEST_LIMIT } from './request-limit';

@Controller()
class ProbeController {
  @Get('board')
  read() {
    return 'ok';
  }
  @Post('board')
  write() {
    return 'ok';
  }
  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  login() {
    return 'ok';
  }
}

describe('Request limit', () => {
  it('lets a whole office read, and keeps the writes and the sign-in held', async () => {
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([REQUEST_LIMIT])],
      controllers: [ProbeController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    const app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const accepted = async (
      method: 'get' | 'post',
      path: string,
      n: number,
    ) => {
      let count = 0;
      for (let i = 0; i < n; i++) {
        const { status } = await request(app.getHttpServer())[method](path);
        if (status !== 429) count++;
      }
      return count;
    };

    try {
      expect(await accepted('get', '/board', 150)).toBe(150);
      expect(await accepted('post', '/board', 70)).toBe(60);
      expect(await accepted('post', '/login', 8)).toBe(5);
    } finally {
      await app.close();
    }
  });
});
