import type { User } from '@/api/types';

/**
 * Who may be added to something held by these sites: the people of one of them, and the
 * super administrators. The server refuses the others. No known site: no restriction.
 */
export function isOfSites(user: Pick<User, 'role' | 'sites'>, siteIds: (number | undefined)[]): boolean {
    const wanted = siteIds.filter((id) => id !== undefined);
    return wanted.length === 0 || user.role === 'SUPER_ADMIN' || !!user.sites?.some((site) => wanted.includes(site.siteId));
}

/** Same rule for a team, which belongs to one site. */
export function isTeamOfSites(group: { siteId?: number }, siteIds: (number | undefined)[]): boolean {
    const wanted = siteIds.filter((id) => id !== undefined);
    return wanted.length === 0 || group.siteId === undefined || wanted.includes(group.siteId);
}
