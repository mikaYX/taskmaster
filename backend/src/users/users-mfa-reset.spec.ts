import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UsersService } from './users.service';

describe('UsersService.resetMfa', () => {
  const user = { findFirst: jest.fn(), update: jest.fn(), findMany: jest.fn() };
  const authService = { revokeSessions: jest.fn() };
  const service = new UsersService(
    { client: { user } } as never,
    authService as never,
    {} as never,
    {} as never,
  );
  const admin = { id: 1, username: 'root', role: 'SUPER_ADMIN' };
  const account = {
    id: 2,
    username: 'jane',
    deletedAt: null,
    mfaEnabled: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    user.findFirst.mockResolvedValue(account);
  });

  it('removes the second factor and signs the account out everywhere', async () => {
    await service.resetMfa(2, admin);

    expect(user.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: {
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryCodesHash: null,
      },
    });
    expect(authService.revokeSessions).toHaveBeenCalledWith(2);
  });

  it.each([
    ['a manager', 2, { ...admin, role: 'MANAGER' }, ForbiddenException],
    ['the own account', 1, admin, BadRequestException],
  ])('refuses %s', async (_name, id, actor, error) => {
    await expect(service.resetMfa(id, actor)).rejects.toThrow(error);
    expect(user.update).not.toHaveBeenCalled();
    expect(authService.revokeSessions).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown account', null, NotFoundException],
    [
      'a deleted account',
      { ...account, deletedAt: new Date() },
      ConflictException,
    ],
    [
      'an account without MFA',
      { ...account, mfaEnabled: false },
      ConflictException,
    ],
  ])('changes nothing for %s', async (_name, found, error) => {
    user.findFirst.mockResolvedValue(found);

    await expect(service.resetMfa(2, admin)).rejects.toThrow(error);
    expect(user.update).not.toHaveBeenCalled();
  });

  it('says who uses MFA only when asked to', async () => {
    const row = {
      id: 2,
      username: 'jane',
      fullname: null,
      email: null,
      role: 'USER',
      mustChangePassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      mfaEnabled: true,
      mfaSecretEncrypted: 'secret',
    };
    user.findMany.mockResolvedValue([row]);

    const [plain] = await service.findAll();
    const [forAdmin] = await service.findAll({ includeMfa: true });

    expect(plain).not.toHaveProperty('mfaEnabled');
    expect(forAdmin.mfaEnabled).toBe(true);
    expect(forAdmin).not.toHaveProperty('mfaSecretEncrypted');
  });
});
