import { BadRequestException } from '@nestjs/common';
import { UsersService, type UserActor } from './users.service';

describe('UsersService - groups chosen at creation', () => {
  const user = {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
  };
  const userSiteAssignment = {
    findMany: jest.fn(),
    create: jest.fn(),
    createMany: jest.fn(),
  };
  const group = { findMany: jest.fn() };
  const site = { findMany: jest.fn() };
  const userGroupMembership = { createMany: jest.fn() };
  const prisma = {
    client: { user, userSiteAssignment, group, site, userGroupMembership },
    getDefaultSiteId: jest.fn(),
  };
  const auth = { hashPassword: jest.fn() };
  const service = new UsersService(
    prisma as never,
    auth as never,
    { log: jest.fn(), logDiff: jest.fn() } as never,
    {} as never,
  );
  const admin: UserActor = { id: 1, username: 'root', role: 'SUPER_ADMIN' };
  const dto = {
    username: 'new.user',
    password: 'N3w!Passw0rd#',
    role: 'USER' as const,
    siteId: 2,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    auth.hashPassword.mockResolvedValue('hash');
    user.findUnique.mockResolvedValue(null);
    user.create.mockResolvedValue({
      id: 7,
      username: dto.username,
      groupMemberships: [],
    });
  });

  it('adds the new account to the requested groups of its site', async () => {
    group.findMany.mockResolvedValue([{ id: 4 }, { id: 5 }]);

    await service.create({ ...dto, groupIds: [4, 5, 4] }, admin);

    expect(group.findMany).toHaveBeenCalledWith({
      where: { id: { in: [4, 5] }, deletedAt: null, siteId: { in: [2] } },
      select: { id: true },
    });
    expect(userGroupMembership.createMany).toHaveBeenCalledWith({
      data: [
        { userId: 7, groupId: 4 },
        { userId: 7, groupId: 5 },
      ],
      skipDuplicates: true,
    });
  });

  it('attaches the account to several sites and accepts the groups of any of them', async () => {
    site.findMany.mockResolvedValue([{ id: 2 }, { id: 3 }]);
    group.findMany.mockResolvedValue([{ id: 4 }, { id: 8 }]);

    await service.create({ ...dto, siteIds: [2, 3], groupIds: [4, 8] }, admin);

    expect(userSiteAssignment.create).toHaveBeenCalledWith({
      data: { userId: 7, siteId: 2, isDefault: true },
    });
    expect(userSiteAssignment.createMany).toHaveBeenCalledWith({
      data: [{ userId: 7, siteId: 3 }],
      skipDuplicates: true,
    });
    expect(group.findMany).toHaveBeenCalledWith({
      where: { id: { in: [4, 8] }, deletedAt: null, siteId: { in: [2, 3] } },
      select: { id: true },
    });
  });

  it('refuses a group that is missing, deleted or on another site, before creating anything', async () => {
    group.findMany.mockResolvedValue([{ id: 4 }]);

    await expect(
      service.create({ ...dto, groupIds: [4, 99] }, admin),
    ).rejects.toThrow(BadRequestException);
    expect(user.create).not.toHaveBeenCalled();
  });

  it('does nothing about groups when none is requested', async () => {
    await service.create(dto, admin);

    expect(group.findMany).not.toHaveBeenCalled();
    expect(userGroupMembership.createMany).not.toHaveBeenCalled();
  });

  it('refuses an unknown site before creating anything', async () => {
    site.findMany.mockResolvedValue([{ id: 2 }]);

    await expect(
      service.create({ ...dto, siteIds: [2, 99] }, admin),
    ).rejects.toThrow(BadRequestException);
    expect(user.create).not.toHaveBeenCalled();
  });
});
