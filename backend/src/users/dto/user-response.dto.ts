import { UserRole } from '@prisma/client';

/**
 * User response DTO - excludes sensitive data.
 * Never exposes: passwordHash, authProvider details
 */
export class UserResponseDto {
  id!: number;
  username!: string;
  fullname!: string | null;
  avatarUrl!: string | null;
  email!: string | null;
  role!: UserRole;
  mustChangePassword!: boolean;
  createdAt!: Date;
  updatedAt!: Date;
  /** Set only for soft-deleted accounts, listed on request by administrators and managers. */
  deletedAt?: Date | null;
  /** Only on the users list, and only for super administrators. */
  mfaEnabled?: boolean;
  groups?: string[];
  groupIds?: number[];
  /** Sites the account is attached to (only on the users list). */
  sites?: {
    siteId: number;
    isDefault: boolean;
    site: { name: string; code: string };
  }[];
}

/**
 * Maps a Prisma User to UserResponseDto.
 * Explicitly excludes sensitive fields.
 */
export function toUserResponse(user: {
  id: number;
  username: string;
  fullname: string | null;
  avatarUrl?: string | null;
  email: string | null;
  role: UserRole;
  mustChangePassword: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  groupMemberships?: { groupId?: number; group: { name: string } }[];
  sites?: {
    siteId: number;
    isDefault: boolean;
    site: { name: string; code: string };
  }[];
}): UserResponseDto {
  return {
    id: user.id,
    username: user.username,
    fullname: user.fullname,
    avatarUrl: user.avatarUrl ?? null,
    email: user.email,
    role: user.role,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    deletedAt: user.deletedAt ?? null,
    groups: user.groupMemberships?.map((m) => m.group.name),
    groupIds: user.groupMemberships?.flatMap((m) => m.groupId ?? []),
    ...(user.sites
      ? {
          sites: user.sites.map((a) => ({
            siteId: a.siteId,
            isDefault: a.isDefault,
            site: { name: a.site.name, code: a.site.code },
          })),
        }
      : {}),
  };
}
