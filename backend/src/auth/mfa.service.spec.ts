import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import type { PrismaService } from '../prisma';
import type { EncryptionService } from '../settings/encryption.service';
import type { SettingsService } from '../settings/settings.service';

// The shared stand-in accepts every code: these tests need the real library.
jest.mock('otplib', () =>
  jest.requireActual('../../../node_modules/otplib/dist/index.cjs'),
);

import { NobleCryptoPlugin, ScureBase32Plugin, TOTP } from 'otplib';
import { MfaService } from './mfa.service';

describe('MfaService', () => {
  const totp = new TOTP({
    crypto: new NobleCryptoPlugin(),
    base32: new ScureBase32Plugin(),
  });
  const secret = totp.generateSecret();
  const recoveryCode = 'ABC123-DEF456';

  let user: Record<string, unknown>;
  let service: MfaService;
  let mfaRequired: boolean;

  beforeEach(async () => {
    mfaRequired = false;
    user = {
      id: 7,
      role: 'USER',
      authProvider: 'LOCAL',
      passwordHash: await bcrypt.hash('My-Password-1!', 4),
      mfaEnabled: true,
      mfaSecretEncrypted: 'encrypted',
      mfaRecoveryCodesHash: JSON.stringify([
        await bcrypt.hash('111111-222222', 4),
        await bcrypt.hash(recoveryCode, 4),
      ]),
    };
    const prisma = {
      client: {
        user: {
          findUnique: jest.fn(async () => user),
          update: jest.fn(async ({ data }) => Object.assign(user, data)),
        },
      },
    } as unknown as PrismaService;
    const encryption = {
      decrypt: () => secret,
    } as unknown as EncryptionService;
    const settings = {
      getRawValue: async (key: string) =>
        key === 'auth.mfa.methods' ? 'authenticator' : String(mfaRequired),
    } as unknown as SettingsService;
    service = new MfaService(prisma, encryption, settings);
  });

  it('accepts the current code of the authenticator', async () => {
    const code = await totp.generate({ secret });
    await expect(service.verifyMfa(7, code)).resolves.toBe(true);
  });

  it('refuses another six-digit code', async () => {
    const code = await totp.generate({ secret });
    const wrong = code === '000000' ? '000001' : '000000';
    await expect(service.verifyMfa(7, wrong)).resolves.toBe(false);
  });

  it('accepts a recovery code once', async () => {
    await expect(service.verifyMfa(7, recoveryCode)).resolves.toBe(true);
    await expect(service.verifyMfa(7, recoveryCode)).resolves.toBe(false);
    expect(JSON.parse(user.mfaRecoveryCodesHash as string)).toHaveLength(1);
  });

  it('accepts a recovery code typed in lower case with spaces around', async () => {
    await expect(service.verifyMfa(7, ' abc123-def456 ')).resolves.toBe(true);
  });

  it.each(['', '12345', 'abc', 'ZZZZZZ-ZZZZZZ'])(
    'refuses %p without failing',
    async (token) => {
      await expect(service.verifyMfa(7, token)).resolves.toBe(false);
    },
  );

  it('asks for a six-digit code when MFA is switched on', async () => {
    user.mfaEnabled = false;
    await expect(service.enableMfa(7, 'abcdef')).rejects.toThrow(
      BadRequestException,
    );
  });

  describe('switching MFA off', () => {
    it.each([
      ['the password', async () => 'My-Password-1!'],
      ['a recovery code', async () => recoveryCode],
      ['the current code', () => totp.generate({ secret })],
    ])('accepts %s', async (_label, confirmation) => {
      await service.disableMfa(7, await confirmation());
      expect(user).toMatchObject({
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryCodesHash: null,
      });
    });

    it('refuses anything else', async () => {
      await expect(service.disableMfa(7, 'guess')).rejects.toThrow(
        BadRequestException,
      );
      expect(user.mfaEnabled).toBe(true);
    });

    it('does not take the local password of an account managed elsewhere', async () => {
      user.authProvider = 'LDAP';
      await expect(service.disableMfa(7, 'My-Password-1!')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('is refused where MFA is required', async () => {
      mfaRequired = true;
      await expect(service.disableMfa(7, 'My-Password-1!')).rejects.toThrow(
        ForbiddenException,
      );
      expect(user.mfaEnabled).toBe(true);
    });
  });
});
