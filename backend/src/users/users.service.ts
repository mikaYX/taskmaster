import type { Prisma } from '@prisma/client';
import { SettingsService } from '../settings/settings.service';
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma';
import { AuthService } from '../auth';
import { isMfaRequired } from '../auth/mfa-policy';
import {
  CreateUserDto,
  UpdateUserDto,
  UserResponseDto,
  toUserResponse,
} from './dto';
import { AuditService } from '../audit/audit.service';
import {
  AuditAction,
  AuditCategory,
  AuditSeverity,
} from '../audit/audit.constants';

/** The authenticated user performing an operation. */
export interface UserActor {
  id: number;
  username: string;
  role: string;
}

/**
 * Users Service.
 *
 * Handles:
 * - CRUD operations for users
 * - Soft delete (set deletedAt instead of removing)
 * - Password management (via AuthService)
 *
 * Security:
 * - Never returns passwordHash
 * - Filters out soft-deleted users by default
 * - Groups included as read-only (no management)
 */
@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Site ids the given user is assigned to (the scope of a manager). */
  private async getSiteIds(userId: number): Promise<number[]> {
    const rows = await this.prisma.client.userSiteAssignment.findMany({
      where: { userId },
      select: { siteId: true },
    });
    return rows.map((row) => row.siteId);
  }

  /**
   * The accounts a person sees: everyone for a super administrator; otherwise those of
   * their sites, by assignment or through a team of those sites, and the super
   * administrators, who can be given any task.
   */
  private async directoryOf(viewer: UserActor): Promise<Prisma.UserWhereInput> {
    if (viewer.role === 'SUPER_ADMIN') return {};
    const mine = await this.getSiteIds(viewer.id);
    return {
      OR: [
        { id: viewer.id },
        { role: 'SUPER_ADMIN' },
        { sites: { some: { siteId: { in: mine } } } },
        {
          groupMemberships: {
            some: { group: { siteId: { in: mine }, deletedAt: null } },
          },
        },
      ],
    };
  }

  /**
   * Authorization for acting on another account.
   * - SUPER_ADMIN: any account.
   * - MANAGER: USER and MANAGER accounts of their sites; never a SUPER_ADMIN or a
   *   guest link. `any-site`: one site in common is enough. `every-site`: all the
   *   sites of the account must be theirs, so that nobody takes over, deletes or
   *   restores an account another manager also answers for.
   * - anyone else: refused.
   * No actor means a trusted internal caller.
   */
  private async assertCanManage(
    actor: UserActor | undefined,
    target: { id: number; role: string },
    reach: 'any-site' | 'every-site',
  ): Promise<void> {
    if (!actor || actor.role === 'SUPER_ADMIN') return;

    if (actor.role !== 'MANAGER') {
      throw new ForbiddenException('Insufficient privileges to manage users.');
    }
    if (target.role !== 'USER' && target.role !== 'MANAGER') {
      this.logger.warn(
        `Privilege escalation attempt: manager ${actor.username} targeted a ${target.role} account (ID: ${target.id})`,
      );
      throw new ForbiddenException(
        'Managers cannot manage administrator or guest accounts.',
      );
    }

    const [mine, theirs] = await Promise.all([
      this.getSiteIds(actor.id),
      this.getSiteIds(target.id),
    ]);
    if (!theirs.some((siteId) => mine.includes(siteId))) {
      throw new ForbiddenException(
        'This account does not belong to one of your sites.',
      );
    }
    if (
      reach === 'every-site' &&
      !theirs.every((siteId) => mine.includes(siteId))
    ) {
      throw new ForbiddenException(
        'This account also belongs to sites you do not manage. Ask a super administrator, or a manager of all its sites.',
      );
    }
  }

  /** Whether an edit touches the person, and not only their sites and groups. */
  private changesIdentity(
    existing: {
      fullname?: string | null;
      email?: string | null;
      avatarUrl?: string | null;
      role: string;
    },
    dto: UpdateUserDto,
  ): boolean {
    return (['fullname', 'email', 'avatarUrl', 'role'] as const).some(
      (field) =>
        dto[field] !== undefined &&
        (dto[field] || null) !== (existing[field] || null),
    );
  }

  /**
   * A deleted account is restored first, never edited or given a password: the
   * person has no access and could be handed credentials by mistake.
   */
  private assertNotDeleted(user: {
    username: string;
    deletedAt?: Date | null;
  }): void {
    if (user.deletedAt) {
      throw new ConflictException(
        `Account "${user.username}" is deleted. Restore it before changing it.`,
      );
    }
  }

  /** Site a new account is attached to; managers are held to their own sites. */
  private async resolveCreationSite(
    requested: number | undefined,
    actor?: UserActor,
  ): Promise<number> {
    if (actor && actor.role !== 'SUPER_ADMIN') {
      if (actor.role !== 'MANAGER') {
        throw new ForbiddenException(
          'Insufficient privileges to create users.',
        );
      }
      const mine = await this.getSiteIds(actor.id);
      const siteId = requested ?? this.prisma.getDefaultSiteId() ?? mine[0];
      if (!siteId || !mine.includes(siteId)) {
        throw new ForbiddenException(
          'Managers can only create users on their own sites.',
        );
      }
      return siteId;
    }

    const siteId = requested ?? this.prisma.getDefaultSiteId();
    if (!siteId) {
      throw new BadRequestException(
        'Cannot create user: no siteId provided and no default site found for the current user.',
      );
    }
    return siteId;
  }

  /**
   * Replaces the sites and/or the groups of an account (an omitted list is left
   * alone). Everything is checked before anything is written. A manager only
   * changes the sites they manage and the groups of those sites; the rest stays.
   * Leaving a site also leaves its groups, and an account keeps at least one site.
   */
  private async applyAccess(
    target: { id: number; username: string },
    requested: { siteIds?: number[]; groupIds?: number[] },
    actor?: UserActor,
  ): Promise<void> {
    const mine =
      actor && actor.role !== 'SUPER_ADMIN'
        ? await this.getSiteIds(actor.id)
        : null;
    const inScope = (siteId: number) => !mine || mine.includes(siteId);

    const current = await this.prisma.client.userSiteAssignment.findMany({
      where: { userId: target.id },
      select: { siteId: true, isDefault: true },
    });
    const currentIds = current.map((a) => a.siteId);

    let finalIds = currentIds;
    if (requested.siteIds) {
      const wanted = [...new Set(requested.siteIds)];
      if (!wanted.every(inScope)) {
        throw new ForbiddenException(
          'Managers can only attach users to their own sites.',
        );
      }
      finalIds = [
        ...new Set([...currentIds.filter((id) => !inScope(id)), ...wanted]),
      ];
      if (finalIds.length === 0) {
        throw new BadRequestException('An account needs at least one site.');
      }
      await this.assertSitesExist(finalIds);
    }
    const addedSites = finalIds.filter((id) => !currentIds.includes(id));
    const removedSites = currentIds.filter((id) => !finalIds.includes(id));

    let addedGroups: number[] = [];
    let removedGroups: number[] = [];
    if (requested.groupIds) {
      const wanted = [...new Set(requested.groupIds)];
      const memberships = await this.prisma.client.userGroupMembership.findMany(
        {
          where: { userId: target.id, group: { deletedAt: null } },
          select: { groupId: true, group: { select: { siteId: true } } },
        },
      );
      const memberOf = memberships.map((m) => m.groupId);
      addedGroups = wanted.filter((id) => !memberOf.includes(id));
      if (addedGroups.length > 0) {
        const joinable = await this.prisma.client.group.findMany({
          where: {
            id: { in: addedGroups },
            deletedAt: null,
            siteId: { in: finalIds.filter(inScope) },
          },
          select: { id: true },
        });
        if (joinable.length !== addedGroups.length) {
          throw new BadRequestException(
            'Some groups do not exist or do not belong to the chosen sites.',
          );
        }
      }
      removedGroups = memberships
        .filter((m) => !wanted.includes(m.groupId) && inScope(m.group.siteId))
        .map((m) => m.groupId);
    }

    if (
      addedSites.length +
        removedSites.length +
        addedGroups.length +
        removedGroups.length ===
      0
    ) {
      return;
    }

    const keepsDefault = current.some(
      (a) => a.isDefault && finalIds.includes(a.siteId),
    );
    const { client } = this.prisma;
    await client.$transaction([
      ...(removedSites.length > 0
        ? [
            client.userGroupMembership.deleteMany({
              where: {
                userId: target.id,
                group: { siteId: { in: removedSites } },
              },
            }),
            client.userSiteAssignment.deleteMany({
              where: { userId: target.id, siteId: { in: removedSites } },
            }),
          ]
        : []),
      ...(addedSites.length > 0
        ? [
            client.userSiteAssignment.createMany({
              data: addedSites.map((siteId) => ({
                userId: target.id,
                siteId,
              })),
              skipDuplicates: true,
            }),
          ]
        : []),
      ...(requested.siteIds && !keepsDefault
        ? [
            client.userSiteAssignment.updateMany({
              where: { userId: target.id, siteId: finalIds[0] },
              data: { isDefault: true },
            }),
          ]
        : []),
      ...(removedGroups.length > 0
        ? [
            client.userGroupMembership.deleteMany({
              where: { userId: target.id, groupId: { in: removedGroups } },
            }),
          ]
        : []),
      ...(addedGroups.length > 0
        ? [
            client.userGroupMembership.createMany({
              data: addedGroups.map((groupId) => ({
                userId: target.id,
                groupId,
              })),
              skipDuplicates: true,
            }),
          ]
        : []),
    ]);

    if (actor) {
      await this.auditService.log({
        action: AuditAction.USER_UPDATED,
        actorId: actor.id,
        actorName: actor.username,
        target: `User:${target.id}`,
        category: AuditCategory.USER,
        severity: AuditSeverity.WARN,
        details: { addedSites, removedSites, addedGroups, removedGroups },
      });
    }
    this.logger.log(`Changed the access of ${target.username} (${target.id})`);
  }

  private async assertSitesExist(siteIds: number[]): Promise<void> {
    const known = await this.prisma.client.site.findMany({
      where: { id: { in: siteIds } },
      select: { id: true },
    });
    if (known.length !== siteIds.length) {
      throw new BadRequestException('Some sites do not exist.');
    }
  }

  /** Groups requested for a new account: they must exist and belong to one of its sites. */
  private async resolveCreationGroups(
    requested: number[] | undefined,
    siteIds: number[],
  ): Promise<number[]> {
    const ids = [...new Set(requested ?? [])];
    if (ids.length === 0) return [];
    const groups = await this.prisma.client.group.findMany({
      where: { id: { in: ids }, deletedAt: null, siteId: { in: siteIds } },
      select: { id: true },
    });
    if (groups.length !== ids.length) {
      throw new BadRequestException(
        'Some groups do not exist or do not belong to the chosen sites.',
      );
    }
    return ids;
  }

  private readonly profileSelect = {
    id: true,
    username: true,
    fullname: true,
    email: true,
    role: true,
    avatarUrl: true,
    mfaEnabled: true,
    authProvider: true,
  } as const;

  async getOwnProfile(userId: number) {
    const user = await this.prisma.client.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: this.profileSelect,
    });
    if (!user) throw new NotFoundException('User not found');
    return this.toOwnProfile(user);
  }

  private async toOwnProfile<T extends { role: string; authProvider: string }>({
    authProvider,
    ...profile
  }: T) {
    return {
      ...profile,
      mfaRequired: await isMfaRequired(this.settings, {
        role: profile.role,
        authProvider,
      }),
    };
  }

  async updateOwnProfile(userId: number, fullname: string) {
    const user = await this.prisma.client.user.update({
      where: { id: userId, deletedAt: null },
      data: { fullname: fullname.trim() || null },
      select: this.profileSelect,
    });
    return this.toOwnProfile(user);
  }

  /**
   * Get users (active ones by default).
   * - includeDeleted: also return soft-deleted accounts.
   * - manageableBy: restrict to the accounts that actor may manage (for a
   *   manager: USER/MANAGER accounts on their sites).
   */
  async findAll(
    options: {
      includeDeleted?: boolean;
      manageableBy?: UserActor;
      /** Adds `mfaEnabled`, which only super administrators are told. */
      includeMfa?: boolean;
      /** The person reading the directory; none for an internal call. */
      viewer?: UserActor;
    } = {},
  ): Promise<UserResponseDto[]> {
    const {
      includeDeleted = false,
      manageableBy,
      includeMfa,
      viewer,
    } = options;
    const where: Record<string, unknown> = {
      ...(includeDeleted ? {} : { deletedAt: null }),
      ...(viewer ? await this.directoryOf(viewer) : {}),
    };

    if (manageableBy && manageableBy.role !== 'SUPER_ADMIN') {
      if (manageableBy.role !== 'MANAGER') return [];
      const mine = await this.getSiteIds(manageableBy.id);
      where.role = { in: ['USER', 'MANAGER'] };
      where.sites = { some: { siteId: { in: mine } } };
    }

    const users = await this.prisma.client.user.findMany({
      where,
      include: {
        groupMemberships: {
          where: { group: { deletedAt: null } },
          include: {
            group: { select: { name: true } },
          },
        },
        sites: {
          select: {
            siteId: true,
            isDefault: true,
            site: { select: { name: true, code: true } },
          },
          orderBy: { siteId: 'asc' },
        },
      },
      orderBy: { username: 'asc' },
    });

    return users.map((user) => ({
      ...toUserResponse(user),
      ...(includeMfa ? { mfaEnabled: user.mfaEnabled } : {}),
    }));
  }

  /**
   * Get a single user by ID.
   */
  async findOne(id: number, viewer?: UserActor): Promise<UserResponseDto> {
    const user = await this.prisma.client.user.findFirst({
      where: {
        id,
        deletedAt: null,
        ...(viewer ? await this.directoryOf(viewer) : {}),
      },
      include: {
        groupMemberships: {
          include: {
            group: { select: { name: true } },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    return toUserResponse(user);
  }

  /**
   * Get a user by username.
   */
  async findByUsername(username: string): Promise<UserResponseDto | null> {
    const user = await this.prisma.client.user.findFirst({
      where: { username, deletedAt: null },
      include: {
        groupMemberships: {
          include: {
            group: { select: { name: true } },
          },
        },
      },
    });

    return user ? toUserResponse(user) : null;
  }

  /**
   * Create a new user.
   */
  async create(
    dto: CreateUserDto,
    actor?: UserActor,
  ): Promise<UserResponseDto> {
    // Check username uniqueness
    const existing = await this.prisma.client.user.findUnique({
      where: { username: dto.username },
    });

    if (existing) {
      // Soft-deleted accounts keep their username, so they block re-creation.
      throw new ConflictException(
        existing.deletedAt
          ? `Username "${dto.username}" belongs to a deleted account. Restore it from the deleted users list instead of creating a new one.`
          : `Username "${dto.username}" already exists`,
      );
    }

    // BLOCK GUEST ROLE via standard endpoint
    if (dto.role === 'GUEST') {
      throw new ConflictException(
        'Guest users cannot be created via the standard user endpoint. Use the dedicated Guest TV Link flow.',
      );
    }

    if (dto.role === 'SUPER_ADMIN' && actor && actor.role !== 'SUPER_ADMIN') {
      this.logger.warn(
        `Privilege escalation attempt: User ${actor.username} tried to create a SUPER_ADMIN`,
      );
      throw new ForbiddenException(
        'Only administrators can create SUPER_ADMIN users.',
      );
    }

    const requestedSites = [
      ...new Set(dto.siteIds?.length ? dto.siteIds : [dto.siteId]),
    ];
    const siteIds: number[] = [];
    for (const requested of requestedSites) {
      siteIds.push(await this.resolveCreationSite(requested, actor));
    }
    if (dto.siteIds?.length) await this.assertSitesExist(siteIds);
    const siteId = siteIds[0];
    const groupIds = await this.resolveCreationGroups(dto.groupIds, siteIds);
    const passwordHash = await this.authService.hashPassword(dto.password);

    const user = await this.prisma.client.user.create({
      data: {
        username: dto.username,
        fullname: dto.fullname,
        email: dto.email,
        passwordHash,
        role: dto.role ?? 'USER',
        authProvider: 'LOCAL',
        mustChangePassword: true,
      },
      include: {
        groupMemberships: {
          include: {
            group: { select: { name: true } },
          },
        },
      },
    });

    await this.prisma.client.userSiteAssignment.create({
      data: { userId: user.id, siteId, isDefault: true },
    });
    if (siteIds.length > 1) {
      await this.prisma.client.userSiteAssignment.createMany({
        data: siteIds.slice(1).map((id) => ({ userId: user.id, siteId: id })),
        skipDuplicates: true,
      });
    }

    if (groupIds.length > 0) {
      await this.prisma.client.userGroupMembership.createMany({
        data: groupIds.map((groupId) => ({ userId: user.id, groupId })),
        skipDuplicates: true,
      });
    }

    this.logger.log(
      `Created user: ${user.username} (ID: ${user.id}) on site ${siteIds.join(', ')}`,
    );
    return toUserResponse(user);
  }

  /**
   * Update an existing user.
   */
  async update(
    id: number,
    dto: UpdateUserDto,
    actor?: UserActor,
  ): Promise<UserResponseDto> {
    const existing = await this.prisma.client.user.findFirst({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    if (existing.role === 'GUEST' || dto.role === 'GUEST') {
      throw new ConflictException(
        'Guest users cannot be managed via the standard user endpoint. Use the dedicated Guest TV Link flow.',
      );
    }

    if (
      dto.role &&
      dto.role !== existing.role &&
      (dto.role === 'SUPER_ADMIN' || existing.role === 'SUPER_ADMIN') &&
      actor &&
      actor.role !== 'SUPER_ADMIN'
    ) {
      this.logger.warn(
        `Privilege escalation attempt: User ${actor.username} tried to change role from ${existing.role} to ${dto.role}`,
      );
      throw new ForbiddenException(
        'Only administrators can grant or revoke the SUPER_ADMIN role.',
      );
    }

    // The sites and groups of a shared account can be arranged by any of its managers;
    // who the person is, and how they sign in, only by someone who manages all its sites.
    await this.assertCanManage(
      actor,
      existing,
      this.changesIdentity(existing, dto) ? 'every-site' : 'any-site',
    );
    this.assertNotDeleted(existing);

    if (dto.siteIds || dto.groupIds) {
      await this.applyAccess(existing, dto, actor);
    }

    const user = await this.prisma.client.user.update({
      where: { id },
      data: {
        fullname: dto.fullname,
        ...(dto.avatarUrl !== undefined && { avatarUrl: dto.avatarUrl }),
        email: dto.email,
        role: dto.role,
      },
      include: {
        groupMemberships: {
          include: {
            group: { select: { name: true } },
          },
        },
      },
    });

    if (actor) {
      await this.auditService.logDiff({
        action: AuditAction.USER_UPDATED,
        actor,
        target: `User:${id}`,
        category: AuditCategory.USER,
        before: existing,
        after: user,
      });

      if (dto.role && dto.role !== existing.role) {
        await this.auditService.log({
          action: AuditAction.USER_ROLE_CHANGED,
          actorId: actor.id,
          actorName: actor.username,
          target: `User:${id}`,
          category: AuditCategory.USER,
          severity: AuditSeverity.WARN,
          details: { from: existing.role, to: dto.role },
        });
      }
    }

    this.logger.log(`Updated user: ${user.username} (ID: ${user.id})`);
    return toUserResponse(user);
  }

  /**
   * Soft delete a user.
   * Sets deletedAt timestamp instead of removing.
   */
  async remove(id: number, actor?: UserActor): Promise<void> {
    const user = await this.prisma.client.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    await this.assertCanManage(actor, user, 'every-site');

    await this.prisma.client.user.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    this.logger.log(`Soft-deleted user: ${user.username} (ID: ${id})`);
  }

  /**
   * Remove the second factor of an account whose owner lost both the phone and
   * the recovery codes. Super administrators only, and never on their own
   * account: turning one's own MFA off asks for a password or a code.
   */
  async resetMfa(id: number, actor: UserActor): Promise<void> {
    if (actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Insufficient privileges.');
    }
    if (actor.id === id) {
      throw new BadRequestException(
        'Use your profile to turn off your own MFA.',
      );
    }

    const user = await this.prisma.client.user.findFirst({ where: { id } });
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    this.assertNotDeleted(user);
    if (!user.mfaEnabled) {
      throw new ConflictException('MFA is not enabled on this account.');
    }

    await this.prisma.client.user.update({
      where: { id },
      data: {
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryCodesHash: null,
      },
    });

    await this.authService.revokeSessions(id);
    this.logger.log(`MFA reset for user: ${user.username} (ID: ${id})`);
  }

  /**
   * Reset a user's password (admin action).
   */
  async resetPassword(
    id: number,
    newPassword: string,
    actor?: UserActor,
  ): Promise<void> {
    const user = await this.prisma.client.user.findFirst({
      where: { id },
    });

    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }

    await this.assertCanManage(actor, user, 'every-site');
    this.assertNotDeleted(user);

    if (user.authProvider !== 'LOCAL') {
      throw new ConflictException(
        'Cannot reset password for external auth provider',
      );
    }

    const passwordHash = await this.authService.hashPassword(newPassword);

    await this.prisma.client.user.update({
      where: { id },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
    });

    await this.authService.revokeSessions(id);
    this.logger.log(`Password reset for user: ${user.username} (ID: ${id})`);
  }

  /**
   * Restore a soft-deleted user.
   */
  async restore(id: number, actor?: UserActor): Promise<UserResponseDto> {
    const user = await this.prisma.client.user.findFirst({
      where: { id, deletedAt: { not: null } },
    });

    if (!user) {
      throw new NotFoundException(`Deleted user with ID ${id} not found`);
    }

    await this.assertCanManage(actor, user, 'every-site');

    const restored = await this.prisma.client.user.update({
      where: { id },
      data: { deletedAt: null },
      include: {
        groupMemberships: {
          include: {
            group: { select: { name: true } },
          },
        },
      },
    });

    this.logger.log(`Restored user: ${restored.username} (ID: ${id})`);
    return toUserResponse(restored);
  }

  /**
   * Update a user's avatar URL (used by POST /users/me/avatar).
   */
  async updateAvatar(userId: number, avatarUrl: string): Promise<void> {
    await this.prisma.client.user.update({
      where: { id: userId },
      data: { avatarUrl } as { avatarUrl: string },
    });
  }

  /**
   * Get user count (for admin dashboard).
   */
  async count(): Promise<{ total: number; active: number }> {
    const [total, active] = await Promise.all([
      this.prisma.client.user.count(),
      this.prisma.client.user.count({ where: { deletedAt: null } }),
    ]);
    return { total, active };
  }
}
