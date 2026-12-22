import type { PrismaService } from '../prisma';
import { type Day, dayOfColumn } from '../common/utils/date.utils';

export interface Assignees {
  groupIds: number[];
  /** Someone is assigned by name, and works whatever happens to the teams. */
  hasUsers: boolean;
}

interface Span {
  start: Day;
  end: Day;
  siteId: number | null;
  groupId: number | null;
  announcedAt: Date;
}

const covers = (span: Span, day: Day) => span.start <= day && day <= span.end;

/** Reads every closure once, then answers for each task without another query. */
export async function loadClosures(client: PrismaService['client']) {
  const rows = await client.closure.findMany({
    select: {
      startDate: true,
      endDate: true,
      siteId: true,
      groupId: true,
      announcedAt: true,
    },
  });
  const spans: Span[] = rows.map((row) => ({
    start: dayOfColumn(row.startDate),
    end: dayOfColumn(row.endDate),
    siteId: row.siteId,
    groupId: row.groupId,
    announcedAt: row.announcedAt,
  }));
  const ofSites = spans.filter((span) => span.groupId === null);
  const ofGroups = spans.filter((span) => span.groupId !== null);
  const assignees = await loadAssignees(client, [
    ...new Set(ofGroups.map((span) => span.groupId as number)),
  ]);

  return {
    /** The closure covering a day for this task, or undefined when nothing can close it. */
    of(
      task: { id: number; siteId?: number | null },
      given: Assignees | undefined = assignees.get(task.id),
    ) {
      const site = ofSites.filter(
        (span) => span.siteId === null || span.siteId === task.siteId,
      );
      // Closed for its teams only when nobody is left to do it.
      const groupIds = given && !given.hasUsers ? given.groupIds : [];
      const teams = groupIds.map((id) =>
        ofGroups.filter((span) => span.groupId === id),
      );
      const canCloseTeams =
        teams.length > 0 && teams.every((list) => list.length > 0);
      if (site.length === 0 && !canCloseTeams) return undefined;

      return (day: Day): { announcedAt: Date } | undefined => {
        const closed = site.find((span) => covers(span, day));
        if (closed || !canCloseTeams) return closed;
        const each = teams.map((list) =>
          list.find((span) => covers(span, day)),
        );
        if (each.some((span) => !span)) return undefined;
        // Only closed once the last team was.
        return (each as Span[]).reduce((a, b) =>
          a.announcedAt > b.announcedAt ? a : b,
        );
      };
    },
  };
}

/** Teams and people of the tasks given to one of these teams. */
async function loadAssignees(
  client: PrismaService['client'],
  closedGroupIds: number[],
): Promise<Map<number, Assignees>> {
  const result = new Map<number, Assignees>();
  if (closedGroupIds.length === 0) return result;
  const tasks = await client.task.findMany({
    where: {
      deletedAt: null,
      groupAssignments: { some: { groupId: { in: closedGroupIds } } },
    },
    select: {
      id: true,
      groupAssignments: { select: { groupId: true } },
      userAssignments: { select: { userId: true }, take: 1 },
    },
  });
  for (const task of tasks) {
    result.set(task.id, {
      groupIds: task.groupAssignments.map((a) => a.groupId),
      hasUsers: task.userAssignments.length > 0,
    });
  }
  return result;
}
