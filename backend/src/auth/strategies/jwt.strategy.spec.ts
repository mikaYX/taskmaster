import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtStrategy, type JwtPayload } from './jwt.strategy';

describe('JwtStrategy.validate', () => {
  const strategy = new JwtStrategy({
    get: () => 'unit-test-secret',
  } as unknown as ConfigService);

  const session = { sub: 7, username: 'alice', role: 'USER' } as JwtPayload;

  it('accepts a session token', () => {
    expect(strategy.validate(session)).toMatchObject({
      id: 7,
      sub: 7,
      username: 'alice',
      role: 'USER',
      groups: [],
      groupIds: [],
      sites: [],
    });
  });

  it('refuses a token issued for another purpose', () => {
    expect(() =>
      strategy.validate({ ...session, type: 'mfa_pending' }),
    ).toThrow(UnauthorizedException);
  });

  it('refuses a token without a role', () => {
    expect(() =>
      strategy.validate({ sub: 7, username: 'alice' } as JwtPayload),
    ).toThrow(UnauthorizedException);
  });
});
