import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma';

export function isExecutionManager(role: string): boolean {
  return ['SUPER_ADMIN', 'ADMIN', 'MANAGER'].includes(role);
}

/**
 * Condition to add when a task, or anything else held by a site, is read or changed by
 * its id: the caller must belong to that site. Not only the selected one: a link from a
 * notification must still work while another site is selected. Elsewhere the record is
 * reported as not found. Super admins and internal calls are not restricted.
 */
export function reachableSites(prisma: PrismaService): {
  siteId?: { in: number[] };
} {
  if (prisma.buildSiteFilter().siteId === undefined || prisma.isSuperAdmin()) {
    return {};
  }
  return { siteId: { in: prisma.getUserSiteIds() } };
}

/**
 * The tasks entrusted to a person: assigned to them or to one of their teams, or
 * delegated to them (or to one of their teams) at this moment. Teams are read from
 * the database: those of the token may be 15 minutes old.
 */
export function entrustedTo(
  userId: number,
  now = new Date(),
): Prisma.TaskWhereInput {
  const theirTeam = { group: { members: { some: { userId } } } };
  return {
    OR: [
      { userAssignments: { some: { userId } } },
      { groupAssignments: { some: theirTeam } },
      {
        delegations: {
          some: {
            startAt: { lte: now },
            endAt: { gt: now },
            OR: [
              { targetUsers: { some: { userId } } },
              { targetGroups: { some: theirTeam } },
            ],
          },
        },
      },
    ],
  };
}

/**
 * Refuses a person or a team that is not of the site. Only what is being added is passed
 * in: what is already there stays, so that an older record can still be changed. Super
 * administrators reach every site.
 */
export async function assertOfSite(
  db: Prisma.TransactionClient,
  siteId: number,
  added: { userIds?: number[]; groupIds?: number[] },
): Promise<void> {
  const userIds = [...new Set(added.userIds)];
  const groupIds = [...new Set(added.groupIds)];
  const [people, teams] = await Promise.all([
    userIds.length
      ? db.user.count({
          where: {
            id: { in: userIds },
            deletedAt: null,
            OR: [{ role: 'SUPER_ADMIN' }, { sites: { some: { siteId } } }],
          },
        })
      : 0,
    groupIds.length
      ? db.group.count({
          where: { id: { in: groupIds }, deletedAt: null, siteId },
        })
      : 0,
  ]);
  if (people !== userIds.length || teams !== groupIds.length) {
    throw new BadRequestException(
      'Only people and teams of this site can be added',
    );
  }
}

export function assertExecutionSite(
  prisma: PrismaService,
  siteId: number,
  role: string,
): void {
  const selected = prisma.buildSiteFilter().siteId;
  if (
    (typeof selected === 'number' && selected !== siteId) ||
    (typeof selected === 'object' && !selected.in.includes(siteId))
  ) {
    throw new ForbiddenException('This task is outside the selected site');
  }
  if (role === 'SUPER_ADMIN') return;
  if (!prisma.getUserSiteIds().includes(siteId)) {
    throw new ForbiddenException('This task is outside your sites');
  }
}
