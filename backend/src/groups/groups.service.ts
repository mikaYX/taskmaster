import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma';
import { assertOfSite } from '../tasks/execution-access';
import {
  CreateGroupDto,
  UpdateGroupDto,
  GroupResponseDto,
  toGroupResponse,
} from './dto';

@Injectable()
export class GroupsService {
  private readonly logger = new Logger(GroupsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** The sites an account is attached to, read from the database (the token can be up to 15 minutes old). */
  private async assignedSiteIds(userId: number): Promise<number[]> {
    const rows = await this.prisma.client.userSiteAssignment.findMany({
      where: { userId },
      select: { siteId: true },
    });
    return rows.map((row) => row.siteId);
  }

  /**
   * The groups of one's own sites only, to read as well as to change them. A
   * super administrator has every site, and a call without a current user is an
   * internal one.
   */
  private async assertSiteAccess(siteId: number): Promise<void> {
    const user = this.prisma.getCurrentUser();
    if (!user || user.role === 'SUPER_ADMIN') return;

    const mine = await this.assignedSiteIds(user.id);
    if (!mine.includes(siteId)) {
      throw new ForbiddenException(
        'This group does not belong to one of your sites.',
      );
    }
  }

  private async accessibleSitesFilter(): Promise<{
    siteId?: { in: number[] };
  }> {
    const user = this.prisma.getCurrentUser();
    if (!user || user.role === 'SUPER_ADMIN') return {};
    return { siteId: { in: await this.assignedSiteIds(user.id) } };
  }

  /**
   * Groups of the site picked in the header. With `allSites`, those of every
   * site the caller has access to, whatever the header says.
   */
  async findAll(allSites = false): Promise<GroupResponseDto[]> {
    const siteFilter = allSites
      ? await this.accessibleSitesFilter()
      : this.prisma.buildSiteFilter();
    const groups = await this.prisma.client.group.findMany({
      where: { deletedAt: null, ...siteFilter },
      include: {
        site: { select: { id: true, name: true, code: true } },
        _count: { select: { members: true } },
      },
      orderBy: { name: 'asc' },
    });

    return groups.map(toGroupResponse);
  }

  async findOne(id: number): Promise<GroupResponseDto> {
    const group = await this.prisma.client.group.findFirst({
      where: { id, deletedAt: null },
      include: {
        site: { select: { id: true, name: true, code: true } },
        members: {
          include: {
            user: {
              select: { id: true, username: true, fullname: true },
            },
          },
        },
        _count: { select: { members: true } },
      },
    });

    if (!group) {
      throw new NotFoundException(`Group with ID ${id} not found`);
    }
    await this.assertSiteAccess(group.siteId);

    return toGroupResponse(group);
  }

  async create(dto: CreateGroupDto): Promise<GroupResponseDto> {
    const user = this.prisma.getCurrentUser();

    let targetSiteId: number;

    if (dto.siteId !== undefined) {
      targetSiteId = dto.siteId;

      if (user && user.role === 'MANAGER') {
        const userSiteIds = this.prisma.getUserSiteIds();
        if (!userSiteIds.includes(targetSiteId)) {
          throw new ForbiddenException(
            `You cannot create groups in site ${targetSiteId}`,
          );
        }
      }

      const siteExists = await this.prisma.client.site.findUnique({
        where: { id: targetSiteId },
      });
      if (!siteExists) {
        throw new NotFoundException(`Site with ID ${targetSiteId} not found`);
      }
    } else {
      let resolvedSiteId: number | undefined;
      const defaultId = this.prisma.getDefaultSiteId();
      if (defaultId != null) {
        const siteExists = await this.prisma.client.site.findUnique({
          where: { id: defaultId },
        });
        if (siteExists) {
          resolvedSiteId = defaultId;
        }
      }
      if (resolvedSiteId === undefined) {
        const firstSite = await this.prisma.client.site.findFirst({
          orderBy: { id: 'asc' },
          select: { id: true },
        });
        if (!firstSite) {
          throw new BadRequestException(
            'No site exists. Create a site first (e.g. via Setup or Settings > Sites).',
          );
        }
        resolvedSiteId = firstSite.id;
      }
      targetSiteId = resolvedSiteId;
    }

    const existing = await this.prisma.client.group.findFirst({
      where: { name: dto.name, deletedAt: null },
    });

    if (existing) {
      throw new ConflictException(`Group "${dto.name}" already exists`);
    }

    const group = await this.prisma.client.group.create({
      data: {
        name: dto.name,
        isSystem: dto.isSystem ?? false,
        description: dto.description,
        siteId: targetSiteId,
      },
      include: {
        site: { select: { id: true, name: true, code: true } },
        _count: { select: { members: true } },
      },
    });

    this.logger.log(
      `Created group: ${group.name} (ID: ${group.id}) in site ${targetSiteId}`,
    );
    return toGroupResponse(group);
  }

  async update(id: number, dto: UpdateGroupDto): Promise<GroupResponseDto> {
    const existing = await this.prisma.client.group.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException(`Group with ID ${id} not found`);
    }
    await this.assertSiteAccess(existing.siteId);

    const user = this.prisma.getCurrentUser();

    if (dto.siteId !== undefined && dto.siteId !== existing.siteId) {
      if (user && user.role === 'MANAGER') {
        const userSiteIds = this.prisma.getUserSiteIds();
        if (!userSiteIds.includes(existing.siteId)) {
          throw new ForbiddenException('You do not have access to this group');
        }
        if (!userSiteIds.includes(dto.siteId)) {
          throw new ForbiddenException(
            `You cannot move group to site ${dto.siteId}`,
          );
        }
      }

      const siteExists = await this.prisma.client.site.findUnique({
        where: { id: dto.siteId },
      });
      if (!siteExists) {
        throw new NotFoundException(`Site with ID ${dto.siteId} not found`);
      }

      this.logger.warn(
        `Group ${id} moved from site ${existing.siteId} to site ${dto.siteId} by user ${user?.id}`,
      );
    }

    if (dto.name && dto.name !== existing.name) {
      const nameExists = await this.prisma.client.group.findFirst({
        where: { name: dto.name, deletedAt: null },
      });
      if (nameExists) {
        throw new ConflictException(`Group "${dto.name}" already exists`);
      }
    }

    const group = await this.prisma.client.group.update({
      where: { id },
      data: {
        name: dto.name,
        description: dto.description,
        siteId: dto.siteId,
      },
      include: {
        site: { select: { id: true, name: true, code: true } },
        _count: { select: { members: true } },
      },
    });

    this.logger.log(`Updated group: ${group.name} (ID: ${id})`);
    return toGroupResponse(group);
  }

  async remove(id: number): Promise<void> {
    const group = await this.prisma.client.group.findFirst({
      where: { id, deletedAt: null },
    });

    if (!group) {
      throw new NotFoundException(`Group with ID ${id} not found`);
    }

    await this.assertSiteAccess(group.siteId);

    if (group.isSystem) {
      throw new ConflictException('Cannot delete a system group');
    }

    // Soft-delete : cohérence avec User et Task (deletedAt au lieu de DELETE physique)
    await this.prisma.client.group.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    this.logger.log(`Soft-deleted group: ${group.name} (ID: ${id})`);
  }

  async addMembers(
    groupId: number,
    userIds: number[],
  ): Promise<GroupResponseDto> {
    const group = await this.prisma.client.group.findFirst({
      where: { id: groupId, deletedAt: null },
    });

    if (!group) {
      throw new NotFoundException(`Group with ID ${groupId} not found`);
    }
    await this.assertSiteAccess(group.siteId);

    const users = await this.prisma.client.user.findMany({
      where: { id: { in: userIds }, deletedAt: null },
      select: { id: true },
    });

    if (users.length !== userIds.length) {
      throw new NotFoundException('One or more users not found');
    }

    // A manager can only put into a group the people who work on that site.
    if (this.prisma.getCurrentUser()?.role === 'MANAGER') {
      const eligible = await this.prisma.client.user.count({
        where: {
          id: { in: userIds },
          deletedAt: null,
          role: { in: ['USER', 'MANAGER'] },
          sites: { some: { siteId: group.siteId } },
        },
      });
      if (eligible !== new Set(userIds).size) {
        throw new ForbiddenException(
          "Managers can only add USER or MANAGER accounts attached to the group's site.",
        );
      }
    }

    const members = await this.prisma.client.userGroupMembership.findMany({
      where: { groupId, userId: { in: userIds } },
      select: { userId: true },
    });
    await assertOfSite(this.prisma.client, group.siteId, {
      userIds: userIds.filter((id) => !members.some((m) => m.userId === id)),
    });

    await this.prisma.client.userGroupMembership.createMany({
      data: userIds.map((userId) => ({ userId, groupId })),
      skipDuplicates: true,
    });

    this.logger.log(`Added ${userIds.length} members to group ${group.name}`);
    return this.findOne(groupId);
  }

  async removeMembers(
    groupId: number,
    userIds: number[],
  ): Promise<GroupResponseDto> {
    const group = await this.prisma.client.group.findFirst({
      where: { id: groupId, deletedAt: null },
    });

    if (!group) {
      throw new NotFoundException(`Group with ID ${groupId} not found`);
    }
    await this.assertSiteAccess(group.siteId);

    await this.prisma.client.userGroupMembership.deleteMany({
      where: {
        groupId,
        userId: { in: userIds },
      },
    });

    this.logger.log(
      `Removed ${userIds.length} members from group ${group.name}`,
    );
    return this.findOne(groupId);
  }

  /** A group can have several leads; only someone already in the group can be one. */
  async setLead(
    groupId: number,
    userId: number,
    isLead: boolean,
  ): Promise<GroupResponseDto> {
    const group = await this.prisma.client.group.findFirst({
      where: { id: groupId, deletedAt: null },
    });

    if (!group) {
      throw new NotFoundException(`Group with ID ${groupId} not found`);
    }
    await this.assertSiteAccess(group.siteId);

    const updated = await this.prisma.client.userGroupMembership.updateMany({
      where: { groupId, userId },
      data: { isLead },
    });
    if (updated.count === 0) {
      throw new NotFoundException(
        `User ${userId} is not a member of group ${groupId}`,
      );
    }

    this.logger.log(
      `${isLead ? 'Made' : 'Stopped making'} user ${userId} a lead of group ${group.name}`,
    );
    return this.findOne(groupId);
  }

  async getMembers(
    groupId: number,
  ): Promise<
    { id: number; username: string; fullname: string | null; isLead: boolean }[]
  > {
    const group = await this.prisma.client.group.findFirst({
      where: { id: groupId, deletedAt: null },
      include: {
        members: {
          include: {
            user: {
              select: { id: true, username: true, fullname: true },
            },
          },
        },
      },
    });

    if (!group) {
      throw new NotFoundException(`Group with ID ${groupId} not found`);
    }
    await this.assertSiteAccess(group.siteId);

    return group.members.map((m) => ({
      id: m.user.id,
      username: m.user.username,
      fullname: m.user.fullname,
      isLead: m.isLead,
    }));
  }

  async count(): Promise<{ total: number; system: number }> {
    const siteFilter = this.prisma.buildSiteFilter();
    const [total, system] = await Promise.all([
      this.prisma.client.group.count({
        where: { deletedAt: null, ...siteFilter },
      }),
      this.prisma.client.group.count({
        where: { deletedAt: null, isSystem: true, ...siteFilter },
      }),
    ]);
    return { total, system };
  }
}
