import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UsersService, type UserActor } from './users.service';

describe('UsersService - changing the sites of an account', () => {
  const user = { findFirst: jest.fn(), update: jest.fn() };
  const userSiteAssignment = {
    findMany: jest.fn(),
    createMany: jest.fn((a: unknown) => a),
    deleteMany: jest.fn((a: unknown) => a),
    updateMany: jest.fn((a: unknown) => a),
  };
  const userGroupMembership = {
    findMany: jest.fn(),
    createMany: jest.fn((a: unknown) => a),
    deleteMany: jest.fn((a: unknown) => a),
  };
  const group = { findMany: jest.fn() };
  const site = { findMany: jest.fn() };
  const $transaction = jest.fn().mockResolvedValue([]);
  const prisma = {
    client: {
      user,
      userSiteAssignment,
      userGroupMembership,
      site,
      group,
      $transaction,
    },
  };
  const service = new UsersService(
    prisma as never,
    {} as never,
    { log: jest.fn(), logDiff: jest.fn() } as never,
    {} as never,
  );
  const admin: UserActor = { id: 1, username: 'root', role: 'SUPER_ADMIN' };
  const manager: UserActor = { id: 10, username: 'mgr', role: 'MANAGER' };

  /** Sites by account id. */
  let assigned: Record<number, { siteId: number; isDefault: boolean }[]>;

  beforeEach(() => {
    jest.clearAllMocks();
    assigned = {
      10: [
        { siteId: 1, isDefault: true },
        { siteId: 2, isDefault: false },
      ],
      5: [
        { siteId: 1, isDefault: true },
        { siteId: 3, isDefault: false },
      ],
    };
    user.findFirst.mockResolvedValue({
      id: 5,
      username: 'u5',
      role: 'USER',
      authProvider: 'LOCAL',
      deletedAt: null,
    });
    user.update.mockResolvedValue({ id: 5, groupMemberships: [] });
    userSiteAssignment.findMany.mockImplementation(
      async ({ where }: { where: { userId: number } }) =>
        assigned[where.userId] ?? [],
    );
    site.findMany.mockImplementation(
      async ({ where }: { where: { id: { in: number[] } } }) =>
        where.id.in.map((id) => ({ id })),
    );
  });

  it('lets an administrator replace the sites and drops the groups of the sites left', async () => {
    await service.update(5, { siteIds: [1, 2] }, admin);

    expect(userSiteAssignment.createMany).toHaveBeenCalledWith({
      data: [{ userId: 5, siteId: 2 }],
      skipDuplicates: true,
    });
    expect(userGroupMembership.deleteMany).toHaveBeenCalledWith({
      where: { userId: 5, group: { siteId: { in: [3] } } },
    });
    expect(userSiteAssignment.deleteMany).toHaveBeenCalledWith({
      where: { userId: 5, siteId: { in: [3] } },
    });
    expect(userSiteAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('gives a new default site when the default one is left', async () => {
    await service.update(5, { siteIds: [3] }, admin);

    expect(userSiteAssignment.updateMany).toHaveBeenCalledWith({
      where: { userId: 5, siteId: 3 },
      data: { isDefault: true },
    });
  });

  it('refuses a manager attaching an account to a site that is not theirs', async () => {
    await expect(
      service.update(5, { siteIds: [1, 9] }, manager),
    ).rejects.toThrow(ForbiddenException);
    expect(user.update).not.toHaveBeenCalled();
  });

  it('keeps the sites of the account that the manager does not manage', async () => {
    // The manager runs sites 1 and 2; the account is on 1 and 3.
    await service.update(5, { siteIds: [2] }, manager);

    expect(userSiteAssignment.createMany).toHaveBeenCalledWith({
      data: [{ userId: 5, siteId: 2 }],
      skipDuplicates: true,
    });
    expect(userSiteAssignment.deleteMany).toHaveBeenCalledWith({
      where: { userId: 5, siteId: { in: [1] } },
    });
    // Site 3 is untouched.
    expect(userGroupMembership.deleteMany).toHaveBeenCalledWith({
      where: { userId: 5, group: { siteId: { in: [1] } } },
    });
  });

  it('refuses an unknown site', async () => {
    site.findMany.mockResolvedValue([{ id: 1 }]);

    await expect(
      service.update(5, { siteIds: [1, 99] }, admin),
    ).rejects.toThrow(BadRequestException);
  });

  it('does nothing when the sites do not change', async () => {
    await service.update(5, { siteIds: [3, 1] }, admin);

    expect($transaction).not.toHaveBeenCalled();
  });

  describe('groups', () => {
    beforeEach(() => {
      // Member of 4 (site 1) and 6 (site 3).
      userGroupMembership.findMany.mockResolvedValue([
        { groupId: 4, group: { siteId: 1 } },
        { groupId: 6, group: { siteId: 3 } },
      ]);
    });

    it('adds and removes only what changes, so that a lead stays a lead', async () => {
      group.findMany.mockResolvedValue([{ id: 5 }]);

      await service.update(5, { groupIds: [4, 5] }, admin);

      expect(group.findMany).toHaveBeenCalledWith({
        where: { id: { in: [5] }, deletedAt: null, siteId: { in: [1, 3] } },
        select: { id: true },
      });
      expect(userGroupMembership.createMany).toHaveBeenCalledWith({
        data: [{ userId: 5, groupId: 5 }],
        skipDuplicates: true,
      });
      expect(userGroupMembership.deleteMany).toHaveBeenCalledWith({
        where: { userId: 5, groupId: { in: [6] } },
      });
      expect(userSiteAssignment.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a group outside the sites of the account, before writing', async () => {
      group.findMany.mockResolvedValue([]);

      await expect(
        service.update(5, { siteIds: [2], groupIds: [4, 9] }, admin),
      ).rejects.toThrow(BadRequestException);
      expect($transaction).not.toHaveBeenCalled();
      expect(user.update).not.toHaveBeenCalled();
    });

    it('keeps the groups of the sites a manager does not manage', async () => {
      await service.update(5, { groupIds: [] }, manager);

      // Group 6 is on site 3, which is not theirs.
      expect(userGroupMembership.deleteMany).toHaveBeenCalledTimes(1);
      expect(userGroupMembership.deleteMany).toHaveBeenCalledWith({
        where: { userId: 5, groupId: { in: [4] } },
      });
    });

    it('only lets a manager add groups of their own sites', async () => {
      group.findMany.mockResolvedValue([]);

      await expect(
        service.update(5, { groupIds: [4, 6, 8] }, manager),
      ).rejects.toThrow(BadRequestException);
      expect(group.findMany.mock.calls[0][0].where.siteId).toEqual({
        in: [1],
      });
    });
  });
});
