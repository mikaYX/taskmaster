import {
  Injectable,
  NotFoundException,
  Logger,
  BadRequestException,
} from '@nestjs/common';
import { TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma';
import { UpsertStatusDto, StatusResponseDto, toStatusResponse } from './dto';
import { NotificationsService } from '../notifications/notifications.service';
import { reachableSites } from '../tasks/execution-access';

/**
 * Status Service.
 *
 * Manages task status for specific dates.
 * Uniqueness: (taskId, instanceDate)
 * Idempotent upsert logic.
 * Audit trail via updatedByUserId/Username.
 */
/** The longest period one request may read. */
const MAX_RANGE_DAYS = 366;

@Injectable()
export class StatusService {
  private readonly logger = new Logger(StatusService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Upsert status - creates if not exists, updates if exists.
   * Idempotent operation.
   */
  async upsert(
    dto: UpsertStatusDto,
    /** Not a number for an API key: the status then only keeps its name. */
    actorId: number | string | null | undefined,
    username: string,
  ): Promise<StatusResponseDto> {
    const userId =
      typeof actorId === 'number' && Number.isInteger(actorId) && actorId > 0
        ? actorId
        : null;
    const task = await this.prisma.client.task.findUnique({
      where: { id: dto.taskId, ...reachableSites(this.prisma) },
      select: { id: true, executionChecklist: true },
    });
    if (!task) throw new NotFoundException(`Task ${dto.taskId} not found`);

    if (
      dto.status === 'SUCCESS' &&
      Array.isArray(task.executionChecklist) &&
      task.executionChecklist.length
    ) {
      throw new BadRequestException(
        'Use the task validation endpoint to complete its checklist',
      );
    }

    const instanceDate = new Date(dto.instanceDate);

    const previous = await this.prisma.client.status.findUnique({
      where: { taskId_instanceDate: { taskId: dto.taskId, instanceDate } },
      select: { status: true },
    });

    const status = await this.prisma.client.status.upsert({
      where: {
        taskId_instanceDate: { taskId: dto.taskId, instanceDate },
      },
      create: {
        taskId: dto.taskId,
        instanceDate,
        status: dto.status,
        comment: dto.comment,
        updatedByUserId: userId,
        updatedByUsername: username,
      },
      update: {
        status: dto.status,
        comment: dto.comment,
        updatedByUserId: userId,
        updatedByUsername: username,
      },
      include: { task: { select: { description: true } } },
    });

    this.notificationsService.notifyTaskFailure(
      dto.taskId,
      { status: dto.status, previousStatus: previous?.status },
      { instanceDate: dto.instanceDate, comment: dto.comment, actor: username },
    );

    this.logger.log(
      `Upserted status for task ${dto.taskId} on ${dto.instanceDate}: ${dto.status}`,
    );
    return toStatusResponse(status);
  }

  /**
   * Get status for a specific task and date.
   */
  async findOne(
    taskId: number,
    instanceDate: string,
  ): Promise<StatusResponseDto> {
    const status = await this.prisma.client.status.findUnique({
      where: {
        taskId_instanceDate: { taskId, instanceDate: new Date(instanceDate) },
        task: reachableSites(this.prisma),
      },
      include: { task: { select: { description: true } } },
    });

    if (!status) {
      throw new NotFoundException(
        `Status for task ${taskId} on ${instanceDate} not found`,
      );
    }

    return toStatusResponse(status);
  }

  /**
   * Get all statuses for a task.
   */
  async findByTask(taskId: number): Promise<StatusResponseDto[]> {
    const statuses = await this.prisma.client.status.findMany({
      where: { taskId, task: reachableSites(this.prisma) },
      include: { task: { select: { description: true } } },
      orderBy: { instanceDate: 'desc' },
    });
    return statuses.map(toStatusResponse);
  }

  /**
   * Get all statuses for a date range.
   */
  async findByDateRange(
    startDate: string,
    endDate: string,
    statusFilter?: TaskStatus,
  ): Promise<StatusResponseDto[]> {
    const from = new Date(startDate);
    const to = new Date(endDate);
    // Refused rather than cut short: a partial answer would pass for a complete one.
    const days = (+to - +from) / 86_400_000;
    if (!(days <= MAX_RANGE_DAYS)) {
      throw new BadRequestException(
        `startDate and endDate must be dates at most ${MAX_RANGE_DAYS} days apart`,
      );
    }
    const siteFilter = this.prisma.buildSiteFilter();
    const statuses = await this.prisma.client.status.findMany({
      where: {
        instanceDate: {
          gte: from,
          lte: to,
        },
        ...(statusFilter && { status: statusFilter }),
        ...(siteFilter.siteId ? { task: { siteId: siteFilter.siteId } } : {}),
      },
      include: { task: { select: { description: true } } },
      orderBy: [{ instanceDate: 'desc' }, { taskId: 'asc' }],
    });
    return statuses.map(toStatusResponse);
  }

  /**
   * Delete a status entry. Like changing it, a completed one is for administrators only:
   * deleting then entering it again would be the same thing.
   */
  async remove(
    taskId: number,
    instanceDate: string,
    role: string,
  ): Promise<void> {
    const status = await this.prisma.client.status.findUnique({
      where: {
        taskId_instanceDate: { taskId, instanceDate: new Date(instanceDate) },
        task: reachableSites(this.prisma),
      },
    });

    if (!status) {
      throw new NotFoundException(
        `Status for task ${taskId} on ${instanceDate} not found`,
      );
    }

    if (
      status.status !== 'RUNNING' &&
      !['ADMIN', 'SUPER_ADMIN'].includes(role)
    ) {
      throw new BadRequestException(
        'Only an admin can modify a completed task status',
      );
    }

    await this.prisma.client.status.delete({
      where: { id: status.id },
    });

    this.logger.log(`Deleted status for task ${taskId} on ${instanceDate}`);
  }

  /**
   * Get status counts for a date range.
   */
  async countByDateRange(
    startDate: string,
    endDate: string,
  ): Promise<Record<TaskStatus, number>> {
    const siteFilter = this.prisma.buildSiteFilter();
    const counts = await this.prisma.client.status.groupBy({
      by: ['status'],
      where: {
        instanceDate: {
          gte: new Date(startDate),
          lte: new Date(endDate),
        },
        ...(siteFilter.siteId ? { task: { siteId: siteFilter.siteId } } : {}),
      },
      _count: true,
    });

    return {
      SUCCESS: counts.find((c) => c.status === 'SUCCESS')?._count ?? 0,
      RUNNING: counts.find((c) => c.status === 'RUNNING')?._count ?? 0,
      FAILED: counts.find((c) => c.status === 'FAILED')?._count ?? 0,
      MISSING: counts.find((c) => c.status === 'MISSING')?._count ?? 0,
    };
  }
}
