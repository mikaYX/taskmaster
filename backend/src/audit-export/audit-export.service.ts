import { photoIdsOf } from '../tasks/photo-answer';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../prisma';
import { SettingsService } from '../settings/settings.service';
import { getEvidenceStorageDir } from '../config/app-paths';
import type { AuditExportQueryDto } from './audit-export-query.dto';
import type {
  AuditFileData,
  AuditFileOccurrence,
  AuditFilePhoto,
} from './audit-file';
import { preparePhoto } from './audit-photo';

export const MAX_PERIOD_DAYS = 366;
export const MAX_OCCURRENCES = 3000;
/** The PDF is built in memory: photos beyond these limits are only referenced. */
export const MAX_PHOTOS = 200;
export const MAX_PHOTO_BYTES = 100 * 1024 * 1024;
export const MAX_LOG_ENTRIES = 1000;
const MAX_LOG_SCANNED = 20_000;
const DAY_MS = 86_400_000;

type Answer = {
  id: string;
  label: string;
  kind: string;
  value: unknown;
  parentId?: string;
  parentLabel?: string;
  conditional?: boolean;
  problem?: boolean;
};

const personName = (
  user?: { username: string; fullname: string | null } | null,
) => user?.fullname || user?.username || null;

/** The validation history kept on a corrective action. */
const actionHistory = (history: unknown) =>
  (Array.isArray(history)
    ? (history as {
        event: string;
        byName: string;
        at: string;
        comment?: string;
      }[])
    : []
  ).map((entry) => ({
    event: entry.event,
    by: entry.byName,
    at: new Date(entry.at),
    comment: entry.comment ?? null,
  }));

/**
 * The corrective action a successful log entry is about. Their routes do not name the
 * task, and a refused attempt is logged under the same action name.
 */
export function auditLogActionId(entry: { details: string | null }) {
  try {
    const { url, status } = JSON.parse(entry.details ?? '{}') as {
      url?: unknown;
      status?: unknown;
    };
    const found = /\/corrective-actions\/(\d+)/.exec(
      typeof url === 'string' ? url : '',
    );
    return found && status === 'SUCCESS' ? Number(found[1]) : null;
  } catch {
    return null;
  }
}

/** The task an audit log entry is about, whichever way it was written. */
export function auditLogTaskId(entry: {
  category: string;
  target: string | null;
  details: string | null;
}): number | null {
  const target = entry.target ?? '';
  const named = /^Task:(\d+)$/.exec(target);
  if (named) return Number(named[1]);
  if (entry.category === 'TASK' && /^\d+$/.test(target)) return Number(target);
  if (!target.includes('/tasks/')) return null;
  try {
    const url = (JSON.parse(entry.details ?? '{}') as { url?: unknown }).url;
    const found = /\/tasks\/(\d+)/.exec(typeof url === 'string' ? url : '');
    return found ? Number(found[1]) : null;
  } catch {
    return null;
  }
}

@Injectable()
export class AuditExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  private period(query: AuditExportQueryDto) {
    const start = new Date(`${query.startDate}T00:00:00.000Z`);
    const end = new Date(`${query.endDate}T00:00:00.000Z`);
    const valid = (date: Date, day: string) =>
      !Number.isNaN(+date) && date.toISOString().startsWith(day);
    if (!valid(start, query.startDate) || !valid(end, query.endDate)) {
      throw new BadRequestException('Invalid date');
    }
    if (end < start) {
      throw new BadRequestException('The end date is before the start date');
    }
    if ((+end - +start) / DAY_MS >= MAX_PERIOD_DAYS) {
      throw new BadRequestException(
        `The period cannot exceed ${MAX_PERIOD_DAYS} days`,
      );
    }
    return { start, end };
  }

  async collect(
    query: AuditExportQueryDto,
    generatedBy: string,
  ): Promise<AuditFileData> {
    const superAdmin = this.prisma.isSuperAdmin();
    // The site is explicit and checked here: an empty site filter would mean "everything".
    if (!superAdmin && !this.prisma.getUserSiteIds().includes(query.siteId)) {
      throw new ForbiddenException('You do not have access to this site');
    }
    const { start, end } = this.period(query);
    const site = await this.prisma.client.site.findUnique({
      where: { id: query.siteId },
      select: { name: true, code: true, timezone: true },
    });
    if (!site) throw new NotFoundException('Site not found');

    // A proof file keeps everything that happened: deleted and analytics-excluded tasks too.
    const where = {
      instanceDate: { gte: start, lte: end },
      task: { siteId: query.siteId },
    };
    const total = await this.prisma.client.status.count({ where });
    if (total > MAX_OCCURRENCES) {
      throw new BadRequestException(
        `${total} occurrences on this period: choose a shorter one (maximum ${MAX_OCCURRENCES})`,
      );
    }
    const task = { select: { name: true, deletedAt: true } };
    const [statuses, actions, overrides] = await Promise.all([
      this.prisma.client.status.findMany({
        where,
        include: { task },
        orderBy: [{ instanceDate: 'asc' }, { taskId: 'asc' }],
      }),
      this.prisma.client.correctiveAction.findMany({
        where,
        include: {
          task,
          assignee: { select: { username: true, fullname: true } },
          assigneeGroup: { select: { name: true } },
          validator: { select: { username: true, fullname: true } },
          validatorGroup: { select: { name: true } },
        },
        orderBy: [{ instanceDate: 'asc' }, { taskId: 'asc' }],
      }),
      this.prisma.client.taskOccurrenceOverride.findMany({
        where: {
          originalDate: { gte: start, lte: end },
          task: { siteId: query.siteId },
        },
        include: { task },
        orderBy: { originalDate: 'asc' },
      }),
    ]);

    const photos = await this.loadPhotos(statuses);
    const day = (date: Date) => date.toISOString().slice(0, 10);
    const named = (t: { name: string; deletedAt: Date | null }) => ({
      taskName: t.name,
      taskDeleted: !!t.deletedAt,
    });

    const occurrences: AuditFileOccurrence[] = statuses.map((status) => ({
      date: day(status.instanceDate),
      ...named(status.task),
      status: status.status,
      by: status.updatedByUsername,
      updatedAt: status.updatedAt,
      comment: status.comment,
      answers: this.describeAnswers(status.executionRecord, photos),
    }));

    const timeZone = String(
      site.timezone ||
        (await this.settings.getRawValue('scheduler.timezone')) ||
        'UTC',
    );

    return {
      site: { name: site.name, code: site.code },
      lang: query.lang ?? 'fr',
      timeZone,
      startDate: query.startDate,
      endDate: query.endDate,
      generatedBy,
      occurrences,
      actions: actions.map((action) => ({
        date: day(action.instanceDate),
        ...named(action.task),
        title: action.title,
        state: action.state,
        assignee:
          personName(action.assignee) ?? action.assigneeGroup?.name ?? null,
        dueDate: action.dueDate ? day(action.dueDate) : null,
        resolution: action.resolution,
        validator:
          personName(action.validator) ?? action.validatorGroup?.name ?? null,
        history: actionHistory(action.history),
        closedAt: action.closedAt,
      })),
      overrides: overrides.map((override) => ({
        date: day(override.originalDate),
        ...named(override.task),
        action: override.action,
        targetDate: override.targetDate ? day(override.targetDate) : null,
        reason: override.reason,
      })),
      // The audit log is reserved to super admins, as in the application.
      log: superAdmin ? await this.loadLog(query.siteId, start, end) : null,
    };
  }

  private describeAnswers(
    record: unknown,
    photos: Map<string, AuditFilePhoto>,
  ): AuditFileOccurrence['answers'] {
    if (!Array.isArray(record)) return [];
    const answers = record as Answer[];
    const recorded = new Set(answers.map((answer) => answer.id));
    return answers.flatMap<AuditFileOccurrence['answers'][number]>((answer) => {
      const nested = !!answer.parentId && recorded.has(answer.parentId);
      // A sub-step whose main step has no answer names it instead.
      const label =
        answer.parentLabel && !nested
          ? `${answer.parentLabel} › ${answer.label}`
          : answer.label;
      const common = {
        kind: answer.kind,
        nested,
        conditional: answer.conditional,
        problem: answer.problem,
      };
      // A photo step only pointed out as a problem has no picture to list.
      if (answer.kind !== 'PHOTO' || !photoIdsOf(answer.value).length) {
        const kind = answer.kind === 'PHOTO' ? 'TEXT' : answer.kind;
        return [
          { ...common, kind, label, value: answer.value, photo: undefined },
        ];
      }
      // One entry, hence one picture and one reference, per photo of the step.
      return photoIdsOf(answer.value).map((id, index, ids) => ({
        ...common,
        label: ids.length > 1 ? `${label} (${index + 1}/${ids.length})` : label,
        value: id,
        photo: photos.get(id),
      }));
    });
  }

  /** The photos named by the checklist answers, checked against their occurrence. */
  private async loadPhotos(
    statuses: {
      taskId: number;
      instanceDate: Date;
      executionRecord: unknown;
    }[],
  ): Promise<Map<string, AuditFilePhoto>> {
    const owners = new Map<string, string>();
    for (const status of statuses) {
      if (!Array.isArray(status.executionRecord)) continue;
      for (const answer of status.executionRecord as Answer[]) {
        if (answer.kind !== 'PHOTO') continue;
        for (const id of photoIdsOf(answer.value)) {
          owners.set(id, `${status.taskId}:${+status.instanceDate}`);
        }
      }
    }
    const photos = new Map<string, AuditFilePhoto>();
    if (!owners.size) return photos;
    const rows = await this.prisma.client.taskEvidence.findMany({
      where: { id: { in: [...owners.keys()] } },
    });
    let count = 0;
    let bytes = 0;
    for (const row of rows) {
      if (owners.get(row.id) !== `${row.taskId}:${+row.instanceDate}`) continue;
      const photo: AuditFilePhoto = { id: row.id, mimeType: row.mimeType };
      photos.set(row.id, photo);
      if (count >= MAX_PHOTOS || bytes >= MAX_PHOTO_BYTES) {
        photo.omitted = 'limit';
        continue;
      }
      let input: Buffer;
      try {
        input = await fs.readFile(join(getEvidenceStorageDir(), row.id));
      } catch {
        photo.omitted = 'missing';
        continue;
      }
      // One at a time: decoding is what costs memory.
      const prepared = await preparePhoto(input, row.mimeType);
      if ('omitted' in prepared) {
        photo.omitted = prepared.omitted;
      } else if (bytes + prepared.data.length > MAX_PHOTO_BYTES) {
        photo.omitted = 'limit';
      } else {
        photo.data = prepared.data;
        count++;
        bytes += prepared.data.length;
      }
    }
    return photos;
  }

  private async loadLog(siteId: number, start: Date, end: Date) {
    const tasks = await this.prisma.client.task.findMany({
      where: { siteId },
      select: { id: true, name: true },
    });
    const names = new Map(tasks.map((task) => [task.id, task.name]));
    const actions = await this.prisma.client.correctiveAction.findMany({
      where: { task: { siteId } },
      select: { id: true, taskId: true },
    });
    const actionTasks = new Map(actions.map((a) => [a.id, a.taskId]));
    const rows = await this.prisma.client.auditLog.findMany({
      where: {
        timestamp: { gte: start, lt: new Date(+end + DAY_MS) },
        OR: [
          { category: 'TASK' },
          { target: { startsWith: 'Task:' } },
          { target: { contains: '/tasks/' } },
        ],
      },
      orderBy: { timestamp: 'asc' },
      take: MAX_LOG_SCANNED + 1,
    });
    const matching = rows.slice(0, MAX_LOG_SCANNED).flatMap((row) => {
      const actionId = auditLogActionId(row);
      const taskId =
        auditLogTaskId(row) ??
        (actionId === null ? null : (actionTasks.get(actionId) ?? null));
      const taskName = taskId === null ? undefined : names.get(taskId);
      return taskName === undefined
        ? []
        : [
            {
              at: row.timestamp,
              actor: row.actorName,
              action: row.action,
              taskName,
            },
          ];
    });
    const retention = Number(process.env.AUDIT_LOG_RETENTION_DAYS ?? 365);
    return {
      entries: matching.slice(0, MAX_LOG_ENTRIES),
      truncated:
        matching.length > MAX_LOG_ENTRIES || rows.length > MAX_LOG_SCANNED,
      retentionDays: Number.isFinite(retention) ? retention : 365,
      incomplete: retention > 0 && +start < Date.now() - retention * DAY_MS,
    };
  }
}
