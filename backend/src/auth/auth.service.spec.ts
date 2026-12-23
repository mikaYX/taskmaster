import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma';
import { JwtService } from '@nestjs/jwt';
import { RefreshTokenService } from './refresh-token.service';
import { MfaService } from './mfa.service';
import { LdapService, LdapUnavailableError } from './ldap.service';
import { REDIS_CLIENT } from '../common/redis/redis.module';
import { UnauthorizedException, Logger } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import * as bcrypt from 'bcrypt';

jest.mock('bcrypt');

describe('AuthService', () => {
  let service: AuthService;
  let prismaClient: any;
  let ldapService: jest.Mocked<LdapService>;
  let jwtService: jest.Mocked<JwtService>;
  let mockRedis: any;
  let mockSettingsService: any;

  beforeEach(async () => {
    prismaClient = {
      user: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    const mockLdapService = {
      authenticate: jest.fn(),
    };

    const mockJwtService = {
      sign: jest.fn().mockReturnValue('token'),
      signAsync: jest.fn().mockResolvedValue('token'),
      verify: jest.fn(),
    };

    const mockRefreshTokenService = {
      createToken: jest
        .fn()
        .mockResolvedValue({ token: 'rt', expiresAt: new Date() }),
      revokeAllUserTokens: jest.fn().mockResolvedValue(undefined),
    };

    mockRedis = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      incr: jest.fn().mockResolvedValue(1),
      expire: jest.fn().mockResolvedValue(1),
    };

    mockSettingsService = {
      getRawValue: jest.fn().mockResolvedValue('false'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: { client: prismaClient } },
        { provide: JwtService, useValue: mockJwtService },
        { provide: RefreshTokenService, useValue: mockRefreshTokenService },
        {
          provide: MfaService,
          useValue: {
            getUserSecret: jest.fn(),
            verifyMfa: jest.fn().mockResolvedValue(true),
          },
        },
        { provide: LdapService, useValue: mockLdapService },
        { provide: SettingsService, useValue: mockSettingsService },
        { provide: REDIS_CLIENT, useValue: mockRedis },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    ldapService = module.get(LdapService);
    jwtService = module.get(JwtService);

    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
  });

  describe('login() with LDAP and JIT', () => {
    it('should authenticate via LDAP and JIT create new user', async () => {
      ldapService.authenticate.mockResolvedValue({
        username: 'newldap',
        email: 'newldap@example.com',
        fullname: 'New Ldap User',
      });
      const newUser = {
        id: 1,
        username: 'newldap',
        role: 'USER',
        groupMemberships: [],
      };
      prismaClient.user.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(newUser);
      prismaClient.user.create.mockResolvedValue(newUser);

      const result = await service.login('newLdap ', 'pass');

      // Normalized username
      expect(ldapService.authenticate).toHaveBeenCalledWith('newldap', 'pass');
      expect(prismaClient.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            username: 'newldap',
            email: 'newldap@example.com',
            fullname: 'New Ldap User',
            authProvider: 'LDAP',
            role: 'USER',
          },
        }),
      );
      expect(result).toHaveProperty('accessToken');
    });

    it('should authenticate via LDAP and update existing LDAP user', async () => {
      ldapService.authenticate.mockResolvedValue({
        username: 'oldldap',
        email: 'updated@example.com',
        fullname: 'Updated Name',
      });
      const oldUser = {
        id: 2,
        username: 'oldldap',
        authProvider: 'LDAP',
        groupMemberships: [],
      };
      prismaClient.user.findFirst.mockResolvedValue(oldUser);
      prismaClient.user.update.mockResolvedValue(oldUser);
      prismaClient.user.findUnique.mockResolvedValue(oldUser);

      await service.login('oldldap', 'pass');

      expect(prismaClient.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 2 },
          data: { email: 'updated@example.com', fullname: 'Updated Name' },
        }),
      );
    });

    it('should throw UnauthorizedException on LDAP account collision (user exists but is not LDAP)', async () => {
      ldapService.authenticate.mockResolvedValue({
        username: 'localadmin',
        email: 'admin@example.com',
        fullname: 'Admin',
      });
      prismaClient.user.findFirst.mockResolvedValue({
        id: 1,
        username: 'localadmin',
        authProvider: 'LOCAL',
      });

      await expect(service.login('localadmin', 'pass')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should fallback to LOCAL auth when LDAP fails/is disabled and user exists as LOCAL', async () => {
      ldapService.authenticate.mockResolvedValue(null);
      const localUser = {
        id: 3,
        username: 'localuser',
        authProvider: 'LOCAL',
        passwordHash: 'hashedpass',
        groupMemberships: [],
      };
      prismaClient.user.findFirst.mockResolvedValue(localUser);
      prismaClient.user.findUnique.mockResolvedValue(localUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result = await service.login('localuser', 'pass');

      expect(bcrypt.compare).toHaveBeenCalledWith('pass', 'hashedpass');
      expect(result).toHaveProperty('accessToken');
      // Lockout gets reset on success
      expect(mockRedis.del).toHaveBeenCalled();
    });

    it('should not reset lockout counters if user requires MFA', async () => {
      ldapService.authenticate.mockResolvedValue(null);
      const mfaUser = {
        id: 5,
        username: 'mfauser',
        authProvider: 'LOCAL',
        passwordHash: 'hashedpass',
        groupMemberships: [],
        mfaEnabled: true,
      };
      prismaClient.user.findFirst.mockResolvedValue(mfaUser);
      prismaClient.user.findUnique.mockResolvedValue(mfaUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result = await service.login('mfauser', 'pass');

      expect(bcrypt.compare).toHaveBeenCalledWith('pass', 'hashedpass');
      expect(result).toHaveProperty('requiresMfa', true);
      // Ensure lockout is not reset during initial login
      expect(mockRedis.del).not.toHaveBeenCalledWith(
        expect.stringContaining('lockout'),
      );

      // Now verify that MFA login DOES reset it
      jwtService.verify.mockReturnValue({
        sub: 5,
        username: 'mfauser',
        type: 'mfa_pending',
      });
      await service.verifyMfaLogin(
        'mfauser',
        'valid-token',
        'agent',
        '127.0.0.1',
      );
      expect(mockRedis.del).toHaveBeenCalledWith(
        expect.stringContaining('lockout'),
      );
    });

    it('finds the account again when the person types another name than the one it has', async () => {
      const profile = {
        username: 'sam@example.com',
        email: 'sam@example.com',
        fullname: 'Sam',
      };
      ldapService.authenticate.mockResolvedValue(profile);
      const account = {
        id: 8,
        username: 'sam@example.com',
        authProvider: 'LDAP',
        role: 'USER',
        groupMemberships: [],
      };
      prismaClient.user.findFirst.mockImplementation(
        async ({ where }: { where: { id?: number; username?: string } }) =>
          where.id === 8 || where.username === account.username
            ? account
            : null,
      );
      prismaClient.user.update.mockResolvedValue(account);

      await expect(service.login('sam', 'pass')).resolves.toHaveProperty(
        'accessToken',
      );
      expect(prismaClient.user.create).not.toHaveBeenCalled();
    });

    it('does not create again the account of a person that was deleted', async () => {
      ldapService.authenticate.mockResolvedValue({
        username: 'gone@example.com',
        email: 'gone@example.com',
        fullname: 'Gone',
      });
      prismaClient.user.findFirst.mockResolvedValue(null);
      prismaClient.user.findUnique.mockResolvedValue({ id: 9 });

      await expect(service.login('gone', 'pass')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prismaClient.user.create).not.toHaveBeenCalled();
    });

    describe('when the directory does not answer', () => {
      beforeEach(() => {
        ldapService.authenticate.mockRejectedValue(new LdapUnavailableError());
        mockRedis.incr.mockClear();
      });

      it.each([
        ['an LDAP account', { id: 4, username: 'sam', authProvider: 'LDAP' }],
        ['an unknown person', null],
      ])('%s is not locked out', async (_case, account) => {
        prismaClient.user.findFirst.mockResolvedValue(account);

        await expect(service.login('sam', 'pass')).rejects.toMatchObject({
          status: 503,
          response: { code: 'DIRECTORY_UNAVAILABLE' },
        });
        expect(mockRedis.incr).not.toHaveBeenCalled();
      });

      it('a local account still signs in', async () => {
        const local = {
          id: 3,
          username: 'admin',
          authProvider: 'LOCAL',
          passwordHash: 'hash',
          groupMemberships: [],
        };
        prismaClient.user.findFirst.mockResolvedValue(local);
        (bcrypt.compare as jest.Mock).mockResolvedValue(true);

        await expect(service.login('admin', 'pass')).resolves.toHaveProperty(
          'accessToken',
        );
      });

      it('a wrong local password is counted, with the same answer as the others', async () => {
        prismaClient.user.findFirst.mockResolvedValue({
          id: 3,
          username: 'admin',
          authProvider: 'LOCAL',
          passwordHash: 'hash',
        });
        (bcrypt.compare as jest.Mock).mockResolvedValue(false);

        await expect(service.login('admin', 'bad')).rejects.toMatchObject({
          status: 503,
          response: { code: 'DIRECTORY_UNAVAILABLE' },
        });
        expect(mockRedis.incr).toHaveBeenCalledWith('lockout:id:admin');
      });
    });

    it('should reject local fallback if user provider is not LOCAL', async () => {
      ldapService.authenticate.mockResolvedValue(null);
      prismaClient.user.findFirst.mockResolvedValue({
        id: 4,
        username: 'ldaponly',
        authProvider: 'LDAP', // Not LOCAL
      });

      await expect(service.login('ldaponly', 'pass')).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('login() refused and lockout', () => {
    const account = {
      id: 3,
      username: 'sam',
      authProvider: 'LOCAL',
      passwordHash: 'hash',
      groupMemberships: [],
    };
    /** Redis as it counts: only what the lockout uses. */
    let store: Map<string, string>;

    beforeEach(() => {
      ldapService.authenticate.mockResolvedValue(null);
      prismaClient.user.findFirst.mockResolvedValue(account);
      (bcrypt.compare as jest.Mock).mockImplementation(
        async (password: string) => password === 'right',
      );
      store = new Map();
      mockRedis.get.mockImplementation(
        async (key: string) => store.get(key) ?? null,
      );
      mockRedis.set.mockImplementation(async (key: string, value: string) => {
        store.set(key, value);
        return 'OK';
      });
      mockRedis.incr.mockImplementation(async (key: string) => {
        const next = Number(store.get(key) ?? 0) + 1;
        store.set(key, String(next));
        return next;
      });
      mockRedis.del.mockImplementation(async (key: string) =>
        store.delete(key) ? 1 : 0,
      );
    });

    const attempt = (password: string, name = 'sam', ip = '192.0.2.1') =>
      service.login(name, password, 'agent', ip);

    it('refuses a wrong password, and says the same for an unknown name', async () => {
      await expect(attempt('wrong')).rejects.toMatchObject({
        status: 401,
        message: 'Invalid credentials',
      });
      prismaClient.user.findFirst.mockResolvedValue(null);
      await expect(attempt('wrong', 'nobody')).rejects.toMatchObject({
        status: 401,
        message: 'Invalid credentials',
      });
    });

    it('takes the same work to refuse an unknown name', async () => {
      (bcrypt.compare as jest.Mock).mockClear();
      prismaClient.user.findFirst.mockResolvedValue(null);
      await expect(attempt('wrong', 'nobody')).rejects.toThrow(
        'Invalid credentials',
      );
      prismaClient.user.findFirst.mockResolvedValue({
        ...account,
        authProvider: 'AZURE_AD',
        passwordHash: null,
      });
      await expect(attempt('wrong', 'sso')).rejects.toThrow(
        'Invalid credentials',
      );
      // One password check each, as for a wrong password.
      expect(bcrypt.compare).toHaveBeenCalledTimes(2);
    });

    it('locks the account after five failures, even with the right password', async () => {
      for (let i = 0; i < 5; i++)
        await expect(attempt('wrong')).rejects.toThrow('Invalid credentials');

      await expect(attempt('right')).rejects.toThrow('temporarily locked');
      // From another address too: the account is what is protected.
      await expect(attempt('right', 'sam', '192.0.2.9')).rejects.toThrow(
        'temporarily locked',
      );
      expect(mockRedis.set).toHaveBeenCalledWith(
        'lockout:id:sam:blocked',
        '1',
        'EX',
        300,
      );
    });

    it('locks the address that tries many accounts', async () => {
      for (let i = 0; i < 5; i++)
        await expect(attempt('wrong', `user${i}`)).rejects.toThrow();
      await expect(attempt('right', 'other')).rejects.toThrow(
        'temporarily locked',
      );
    });

    it('does not lock an address the administrator exempted, only the account', async () => {
      process.env.AUTH_LOCKOUT_IP_WHITELIST = '198.51.100.7, 192.0.2.1';
      try {
        for (let i = 0; i < 12; i++)
          await expect(attempt('wrong', `user${i}`)).rejects.toThrow();
        await expect(attempt('right')).resolves.toHaveProperty('accessToken');

        for (let i = 0; i < 5; i++)
          await expect(attempt('wrong')).rejects.toThrow();
        await expect(attempt('right')).rejects.toThrow('temporarily locked');
      } finally {
        delete process.env.AUTH_LOCKOUT_IP_WHITELIST;
      }
    });

    it('starts from zero after a successful sign-in', async () => {
      for (let i = 0; i < 4; i++)
        await expect(attempt('wrong')).rejects.toThrow();
      await expect(attempt('right')).resolves.toHaveProperty('accessToken');
      await expect(attempt('wrong')).rejects.toThrow('Invalid credentials');
      await expect(attempt('right')).resolves.toHaveProperty('accessToken');
    });
  });

  describe('loginOidc() username normalization', () => {
    it('should use normalized username for both lookup and create', async () => {
      const profile = {
        username: ' OidcUser ',
        email: 'oidc@example.com',
        fullname: 'OIDC User',
        issuer: 'https://idp.example',
        providerUserId: 'sub-10',
      };

      const createdUser = {
        id: 10,
        username: 'oidcuser',
        role: 'USER',
        groupMemberships: [],
        mustChangePassword: false,
      };

      // No account under this identifier nor this name; then createdUser for completeLogin
      prismaClient.user.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(createdUser);
      prismaClient.user.findUnique.mockResolvedValue(null);
      prismaClient.user.create.mockResolvedValue(createdUser);

      const result = await service.loginOidc(profile);

      // Lookup should use normalized username
      expect(prismaClient.user.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            username: 'oidcuser',
          }),
        }),
      );
      // Create should use normalized username, not raw
      expect(prismaClient.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            username: 'oidcuser',
            authProvider: 'OIDC',
          }),
        }),
      );
      expect(result).toHaveProperty('accessToken');
    });

    it('should update existing OIDC user profile on login', async () => {
      const profile = {
        username: 'existingOidc',
        email: 'updated@example.com',
        fullname: 'Updated Name',
        issuer: 'https://idp.example',
        providerUserId: 'sub-11',
      };

      const existingUser = {
        id: 11,
        username: 'existingoidc',
        authProvider: 'OIDC',
        role: 'USER',
        groupMemberships: [],
        mustChangePassword: false,
      };

      prismaClient.user.findFirst
        .mockResolvedValueOnce(existingUser)
        .mockResolvedValueOnce(existingUser);
      prismaClient.user.update.mockResolvedValue(existingUser);

      await service.loginOidc(profile);

      expect(prismaClient.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 11 },
          data: { email: 'updated@example.com', fullname: 'Updated Name' },
        }),
      );
    });

    it('should reject OIDC login if user exists with different authProvider', async () => {
      const profile = {
        username: 'localUser',
        email: 'local@example.com',
        fullname: 'Local User',
        issuer: 'https://idp.example',
        providerUserId: 'sub-12',
      };

      prismaClient.user.findFirst.mockResolvedValue(null);
      prismaClient.user.findUnique.mockResolvedValue({
        id: 12,
        username: 'localuser',
        authProvider: 'LOCAL',
      });

      await expect(service.loginOidc(profile)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('getSession with passkey enforcement logic', () => {
    const mockUserBase = {
      id: 1,
      username: 'testuser',
      fullname: 'Test User',
      role: 'USER',
      authProvider: 'LOCAL',
      mfaEnabled: false,
      mustChangePassword: false,
      groupMemberships: [],
      sites: [],
      passkeys: [],
    };

    beforeEach(() => {
      mockSettingsService.getRawValue.mockImplementation(
        async (key: string) => {
          if (key === 'auth.passkeys.enabled') return 'true';
          return 'false';
        },
      );
    });

    it('rebuilds cached sessions from before the password renewal field existed', async () => {
      mockRedis.get.mockResolvedValue(
        JSON.stringify({ id: 1, role: 'USER', passkeyPolicy: 'disabled' }),
      );
      prismaClient.user.findFirst.mockResolvedValue({
        ...mockUserBase,
        mustChangePassword: true,
      });
      expect((await service.getSession(1))?.mustChangePassword).toBe(true);
      expect(prismaClient.user.findFirst).toHaveBeenCalled();
    });
    it('tells whether MFA is required and set up', async () => {
      prismaClient.user.findFirst.mockResolvedValue(mockUserBase);
      expect(await service.getSession(1)).toMatchObject({
        mfaPolicy: 'optional',
        hasMfa: false,
      });

      mockSettingsService.getRawValue.mockImplementation(async (key: string) =>
        String(key === 'auth.mfa.required'),
      );
      prismaClient.user.findFirst.mockResolvedValue({
        ...mockUserBase,
        mfaEnabled: true,
      });
      expect(await service.getSession(1)).toMatchObject({
        mfaPolicy: 'required',
        hasMfa: true,
      });
    });
    it('asks only a local account to renew its password', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        ...mockUserBase,
        authProvider: 'OIDC',
        mustChangePassword: true,
      });
      expect((await service.getSession(1))?.mustChangePassword).toBe(false);
    });
    it('invalidates a previously cached session at successful login', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        ...mockUserBase,
        mustChangePassword: true,
      });
      expect((await service.completeLogin(1)).mustChangePassword).toBe(true);
      expect(mockRedis.del).toHaveBeenCalledWith('session:1');
    });
    it('should return passkeysEnabled=false if auth.passkeys.enabled is false', async () => {
      prismaClient.user.findFirst.mockResolvedValue(mockUserBase);
      mockSettingsService.getRawValue.mockResolvedValue('false');

      const session = await service.getSession(1);
      expect(session).toMatchObject({
        passkeysEnabled: false,
        passkeyPolicy: 'disabled',
        hasPasskey: false,
      });
    });

    it('should return passkeyPolicy=optional for USER by default when passkeys are enabled', async () => {
      prismaClient.user.findFirst.mockResolvedValue(mockUserBase);

      const session = await service.getSession(1);
      expect(session).toMatchObject({
        passkeyPolicy: 'optional',
      });
    });

    it('should return passkeyPolicy=required for USER if security.enforcement.passkeys.user is true', async () => {
      prismaClient.user.findFirst.mockResolvedValue(mockUserBase);
      mockSettingsService.getRawValue.mockImplementation(
        async (key: string) => {
          if (key === 'auth.passkeys.enabled') return 'true';
          if (key === 'security.enforcement.passkeys.user') return 'true';
          return 'false';
        },
      );

      const session = await service.getSession(1);
      expect(session).toMatchObject({
        passkeyPolicy: 'required',
      });
    });

    it('should resolve anti-conflict for MANAGER: required if userReq is true', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        ...mockUserBase,
        role: 'MANAGER',
      });
      mockSettingsService.getRawValue.mockImplementation(
        async (key: string) => {
          if (key === 'auth.passkeys.enabled') return 'true';
          if (key === 'auth.requirements.user.passkeys') return 'true';
          return 'false';
        },
      );

      const session = await service.getSession(1);
      expect(session).toMatchObject({
        passkeyPolicy: 'required',
      });
    });

    it('never applies a passkey policy to a GUEST (TV screens cannot hold one), even when required', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        ...mockUserBase,
        role: 'GUEST',
      });
      mockSettingsService.getRawValue.mockImplementation(
        async (key: string) => {
          if (key === 'auth.passkeys.enabled') return 'true';
          if (
            key === 'auth.requirements.guest.passkeys' ||
            key === 'security.enforcement.passkeys.guest'
          )
            return 'true';
          return 'false';
        },
      );

      const session = await service.getSession(1);
      expect(session).toMatchObject({
        passkeyPolicy: 'disabled',
      });
    });

    it('should return hasPasskey=true if user has configured passkeys', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        ...mockUserBase,
        passkeys: [{ id: 'pk-123' }],
      });

      const session = await service.getSession(1);
      expect(session).toMatchObject({
        hasPasskey: true,
        passkeyPolicy: 'optional', // default from mockSettings
      });
    });
  });

  describe('session length handed to the cookie', () => {
    const liveUser = (role: string) => ({
      id: 4,
      username: 'someone',
      role,
      mustChangePassword: false,
      groupMemberships: [],
      sites: [],
    });

    it('passes the role to the token store and returns the real expiry of the refresh token', async () => {
      const expiresAt = new Date(Date.now() + 1440 * 60_000);
      const refreshTokens = (service as any).refreshTokenService;
      refreshTokens.createToken.mockResolvedValue({ token: 'rt', expiresAt });
      prismaClient.user.findFirst.mockResolvedValue(liveUser('MANAGER'));

      const result = await service.completeLogin(4, 'ua', '10.0.0.1');

      expect(refreshTokens.createToken).toHaveBeenCalledWith(
        4,
        'ua',
        '10.0.0.1',
        undefined,
        'MANAGER',
      );
      expect(result.refreshExpiresAt).toBe(expiresAt);
    });

    it('returns the expiry of the rotated token on refresh', async () => {
      const expiresAt = new Date(Date.now() + 1440 * 60_000);
      const refreshTokens = (service as any).refreshTokenService;
      refreshTokens.rotateToken = jest
        .fn()
        .mockResolvedValue({ token: 'rt2', expiresAt, userId: 4 });
      prismaClient.user.findFirst.mockResolvedValue(liveUser('USER'));

      const result = await service.refreshTokens('rt1');

      expect(result.refreshToken).toBe('rt2');
      expect(result.refreshExpiresAt).toBe(expiresAt);
    });
  });

  describe('the screen of a TV account', () => {
    const claimsOf = (callIndex = 0) =>
      (jwtService.sign as jest.Mock).mock.calls[callIndex][0];

    it('is carried by the access token of a guest, defaulting to the board', () => {
      service.generateAccessToken(9, 'tv', 'GUEST', [], [], [], 'ANALYTICS');
      service.generateAccessToken(9, 'tv', 'GUEST', [], [], [], null);
      service.generateAccessToken(9, 'tv', 'GUEST', [], [], []);

      expect(claimsOf(0).guestView).toBe('ANALYTICS');
      expect(claimsOf(1).guestView).toBe('DASHBOARD');
      expect(claimsOf(2).guestView).toBe('DASHBOARD');
    });

    it('is never put in the token of anyone else', () => {
      service.generateAccessToken(
        2,
        'boss',
        'MANAGER',
        [],
        [],
        [],
        'ANALYTICS',
      );

      expect(claimsOf(0)).not.toHaveProperty('guestView');
    });

    it('is returned with the session so the web app can open the right screen', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        id: 9,
        username: 'tv',
        fullname: 'TV',
        role: 'GUEST',
        guestView: 'ANALYTICS',
        mustChangePassword: false,
        groupMemberships: [],
        sites: [],
        passkeys: [],
      });

      await expect(service.getSession(9)).resolves.toMatchObject({
        guestView: 'ANALYTICS',
      });
    });

    it('is the board for a guest without a screen (account from before screens existed)', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        id: 9,
        username: 'tv',
        fullname: 'TV',
        role: 'GUEST',
        guestView: null,
        mustChangePassword: false,
        groupMemberships: [],
        sites: [],
        passkeys: [],
      });

      await expect(service.getSession(9)).resolves.toMatchObject({
        guestView: 'DASHBOARD',
      });
    });

    it('is null for every other role', async () => {
      prismaClient.user.findFirst.mockResolvedValue({
        id: 2,
        username: 'u',
        fullname: 'U',
        role: 'USER',
        guestView: null,
        mustChangePassword: false,
        groupMemberships: [],
        sites: [],
        passkeys: [],
      });

      await expect(service.getSession(2)).resolves.toMatchObject({
        guestView: null,
      });
    });
  });

  describe('changePassword()', () => {
    const localUser = {
      id: 7,
      deletedAt: null,
      authProvider: 'LOCAL',
      passwordHash: 'old-hash',
    };

    beforeEach(() => {
      prismaClient.user.findUnique.mockResolvedValue(localUser);
      prismaClient.user.update.mockResolvedValue({});
      (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
    });

    it('rejects a wrong current password without touching the hash', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        service.changePassword(7, 'NewPassw0rd!!x', 'wrong'),
      ).rejects.toThrow('Current password is incorrect');
      expect(prismaClient.user.update).not.toHaveBeenCalled();
    });

    it('rejects a new password identical to the current one', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(
        service.changePassword(7, 'SamePassw0rd!!', 'SamePassw0rd!!'),
      ).rejects.toThrow('must be different');
      expect(prismaClient.user.update).not.toHaveBeenCalled();
    });

    it('stores the new hash and clears mustChangePassword', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await service.changePassword(7, 'NewPassw0rd!!x', 'OldPassw0rd!!x');

      expect(bcrypt.compare).toHaveBeenCalledWith('OldPassw0rd!!x', 'old-hash');
      expect(prismaClient.user.update).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { passwordHash: 'new-hash', mustChangePassword: false },
      });
    });

    it('signs the other devices out and keeps the current one', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      const refreshTokens = (service as any).refreshTokenService;

      await service.changePassword(
        7,
        'NewPassw0rd!!x',
        'OldPassw0rd!!x',
        'current-refresh-token',
      );

      expect(refreshTokens.revokeAllUserTokens).toHaveBeenCalledWith(
        7,
        'current-refresh-token',
      );
      expect(mockRedis.del).toHaveBeenCalledWith('session:7');
    });
  });
});
