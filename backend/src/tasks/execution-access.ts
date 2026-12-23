import { ForbiddenException } from '@nestjs/common';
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
