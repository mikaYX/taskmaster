import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthController } from '../auth.controller';
import { MfaController } from '../mfa.controller';
import { PasskeysController } from '../passkeys.controller';
import { assertAccountStepsDone } from './account-steps';

jest.mock('@nestjs/passport', () => ({
  AuthGuard: () =>
    class {
      canActivate() {
        return true;
      }
    },
  PassportStrategy: () => class {},
}));

import { CompositeAuthGuard } from './composite-auth.guard';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('compulsory account steps', () => {
  const ready = {
    mustChangePassword: false,
    mfaPolicy: 'optional',
    hasMfa: false,
    passkeyPolicy: 'optional',
    hasPasskey: false,
  };
  const user = { sub: 7, role: 'USER' };
  const anyRoute = () => undefined;
  let getSession: jest.Mock;

  const contextOf = (handler: unknown, controller: unknown = class {}) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user, headers: {} }) }),
      getHandler: () => handler,
      getClass: () => controller,
    }) as unknown as ExecutionContext;

  const check = (
    session: Record<string, unknown> | null,
    context = contextOf(anyRoute),
    account: { sub?: number; role?: string } = user,
  ) => {
    getSession = jest.fn().mockResolvedValue(session);
    return assertAccountStepsDone(
      context,
      new Reflector(),
      { getSession } as never,
      account,
    );
  };

  it('lets a ready account through', async () => {
    await expect(check(ready)).resolves.toBeUndefined();
  });

  it.each([
    ['PASSWORD_CHANGE_REQUIRED', { mustChangePassword: true }],
    ['MFA_REQUIRED', { mfaPolicy: 'required' }],
    ['PASSKEY_REQUIRED', { passkeyPolicy: 'required' }],
  ])('refuses with %s', async (code, pending) => {
    const error = await check({ ...ready, ...pending }).catch((e) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toMatchObject({ statusCode: 403, code });
  });

  it('asks for the password first, then MFA, then the passkey', async () => {
    const pending = {
      ...ready,
      mustChangePassword: true,
      mfaPolicy: 'required',
      passkeyPolicy: 'required',
    };
    const codeOf = async (session: Record<string, unknown>) =>
      (await check(session).catch((e) => e)).getResponse().code;
    expect(await codeOf(pending)).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(await codeOf({ ...pending, mustChangePassword: false })).toBe(
      'MFA_REQUIRED',
    );
    expect(
      await codeOf({ ...pending, mustChangePassword: false, hasMfa: true }),
    ).toBe('PASSKEY_REQUIRED');
  });

  it('accepts an account that has done them', async () => {
    await expect(
      check({
        ...ready,
        mfaPolicy: 'required',
        hasMfa: true,
        passkeyPolicy: 'required',
        hasPasskey: true,
      }),
    ).resolves.toBeUndefined();
  });

  it('refuses an account deleted after its token was issued', async () => {
    await expect(check(null)).rejects.toThrow(UnauthorizedException);
  });

  it('has no step for an API key', async () => {
    await check(null, contextOf(anyRoute), {
      sub: 'apikey:3' as never,
      role: 'API_KEY',
    });
    expect(getSession).not.toHaveBeenCalled();
  });

  it.each([
    [AuthController, 'getSession'],
    [AuthController, 'changePassword'],
    [AuthController, 'logout'],
    [MfaController, 'generate'],
    [MfaController, 'enable'],
    [PasskeysController, 'generateRegistrationOptions'],
    [PasskeysController, 'verifyRegistration'],
  ])('keeps %p.%s reachable', async (controller, method) => {
    const handler = (controller.prototype as never)[method];
    await expect(
      check(
        { ...ready, mustChangePassword: true, mfaPolicy: 'required' },
        contextOf(handler, controller),
      ),
    ).resolves.toBeUndefined();
  });

  it('is applied by both authentication guards', async () => {
    const authService = {
      getSession: jest
        .fn()
        .mockResolvedValue({ ...ready, mfaPolicy: 'required' }),
    } as never;
    const cls = { set: jest.fn() } as never;
    const prisma = {
      client: {
        userSiteAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      },
    } as never;
    for (const guard of [
      new JwtAuthGuard(cls, new Reflector(), authService),
      new CompositeAuthGuard(cls, prisma, new Reflector(), authService),
    ]) {
      await expect(guard.canActivate(contextOf(anyRoute))).rejects.toThrow(
        ForbiddenException,
      );
    }
  });
});
