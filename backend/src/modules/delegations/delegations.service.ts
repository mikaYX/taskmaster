import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditAction, AuditCategory } from '../../audit/audit.constants';
import { AuditService } from '../../audit/audit.service';
import { EmailService } from '../../email/email.service';
import { PrismaService } from '../../prisma/prisma.service';
import { assertOfSite, reachableSites } from '../../tasks/execution-access';
import { BeneficiaryResolverService } from './beneficiary-resolver.service';
import {
  CreateBulkDelegationDto,
  CreateDelegationDto,
} from './dto/create-delegation.dto';
import { UpdateDelegationDto } from './dto/update-delegation.dto';

@Injectable()
export class DelegationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly emailService: EmailService,
    private readonly beneficiaryResolver: BeneficiaryResolverService,
  ) {}

  /** The site of the task, once the caller is known to reach it. */
  private async assertTaskReachable(taskId: number): Promise<number> {
    const task = await this.prisma.client.task.findUnique({
      where: { id: taskId, ...reachableSites(this.prisma) },
      select: { siteId: true },
    });
    if (!task) throw new NotFoundException(`Task ${taskId} not found`);
    return task.siteId;
  }

  /**
   * Refuses a period that another delegation of the task already covers. The task is
   * locked, so that two requests made at the same moment cannot both pass.
   */
  private async assertPeriodFree(
    tx: Prisma.TransactionClient,
    taskId: number,
    period: { startAt: Date; endAt: Date },
    except?: number,
  ): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "tasks" WHERE "id" = ${taskId} FOR NO KEY UPDATE`;
    const other = await tx.taskDelegation.findFirst({
      where: {
        taskId,
        ...(except !== undefined && { id: { not: except } }),
        startAt: { lt: period.endAt },
        endAt: { gt: period.startAt },
      },
      select: { id: true },
    });
    if (other) {
      throw new ConflictException(
        'Une délégation existe déjà sur cette période pour cette tâche.',
      );
    }
  }

  async create(taskId: number, dto: CreateDelegationDto, adminId: number) {
    const siteId = await this.assertTaskReachable(taskId);
    return this.createOn({ id: taskId, siteId }, dto, adminId);
  }

  /** The task was already checked. */
  private async createOn(
    { id: taskId, siteId }: { id: number; siteId: number },
    dto: CreateDelegationDto,
    adminId: number,
    options: { notify?: boolean } = {},
  ) {
    if (new Date(dto.startAt) >= new Date(dto.endAt)) {
      throw new BadRequestException('startAt must be before endAt');
    }

    try {
      const targetUserIds = dto.targetUserIds || [];
      const targetGroupIds = dto.targetGroupIds || [];

      if (targetUserIds.length === 0 && targetGroupIds.length === 0) {
        throw new BadRequestException(
          'At least one target user or group must be provided',
        );
      }

      await assertOfSite(this.prisma.client, siteId, {
        userIds: targetUserIds,
        groupIds: targetGroupIds,
      });

      const period = {
        startAt: new Date(dto.startAt),
        endAt: new Date(dto.endAt),
      };
      const delegation = await this.prisma.client.$transaction(async (tx) => {
        await this.assertPeriodFree(tx, taskId, period);
        return tx.taskDelegation.create({
          data: {
            taskId,
            delegatedById: adminId,
            ...period,
            reason: dto.reason,
            targetUsers: {
              create: targetUserIds.map((userId) => ({ userId })),
            },
            targetGroups: {
              create: targetGroupIds.map((groupId) => ({ groupId })),
            },
          },
          include: {
            targetUsers: true,
            targetGroups: true,
          },
        });
      });

      // Log action
      await this.auditService.log({
        action: AuditAction.DELEGATION_CREATED,
        actorId: adminId,
        target: `TaskDelegation:${delegation.id}`,
        category: AuditCategory.TASK,
        details: { taskId, ...dto },
      });

      // Send notifications
      if (options.notify !== false)
        await this.notifyDelegationCreated(delegation);

      return delegation;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2010' // Raw query mapping exception OR Constraint error
      ) {
        if (error.message.includes('no_overlapping_delegations')) {
          throw new ConflictException(
            'Une délégation existe déjà sur cette période pour cette tâche.',
          );
        }
      }
      // P2002 or QueryFailedError may be caught instead depending on prisma Driver
      if (error?.message?.includes('no_overlapping_delegations')) {
        throw new ConflictException(
          'Une délégation existe déjà sur cette période pour cette tâche.',
        );
      }
      throw error;
    }
  }

  /**
   * Creates the same delegation on every task the caller can see. Each task succeeds or fails on
   * its own (an overlapping delegation on one task must not block the others), and the people
   * concerned get a single email instead of one per task.
   */
  async createMany(dto: CreateBulkDelegationDto, adminId: number) {
    if (new Date(dto.startAt) >= new Date(dto.endAt)) {
      throw new BadRequestException('startAt must be before endAt');
    }
    const { taskIds, ...delegation } = dto;
    const tasks = await this.prisma.client.task.findMany({
      where: {
        id: { in: taskIds },
        deletedAt: null,
        ...this.prisma.buildSiteFilter(),
      },
      select: { id: true, name: true, siteId: true },
    });
    const found = new Map(tasks.map((task) => [task.id, task]));
    const created: { taskId: number; delegationId: number }[] = [];
    const failed: {
      taskId: number;
      taskName: string | null;
      reason: string;
      code?: 'OVERLAP';
    }[] = [];
    let first: Awaited<ReturnType<DelegationsService['create']>> | undefined;
    for (const taskId of taskIds) {
      const task = found.get(taskId);
      if (task === undefined) {
        failed.push({ taskId, taskName: null, reason: 'Task not found' });
        continue;
      }
      try {
        const result = await this.createOn(task, delegation, adminId, {
          notify: false,
        });
        first ??= result;
        created.push({ taskId, delegationId: result.id });
      } catch (error) {
        failed.push({
          taskId,
          taskName: task.name,
          reason: error instanceof Error ? error.message : 'Unknown error',
          // The screen words this one in the language of the reader.
          ...(error instanceof ConflictException && {
            code: 'OVERLAP' as const,
          }),
        });
      }
    }
    if (first)
      await this.notifyBulkDelegationCreated(
        first,
        created.map(({ taskId }) => found.get(taskId)!.name),
      );
    return { created, failed };
  }

  private async notifyBulkDelegationCreated(
    delegation: Awaited<ReturnType<DelegationsService['create']>>,
    taskNames: string[],
  ) {
    try {
      const beneficiaryIds =
        await this.beneficiaryResolver.resolveBeneficiaryUserIdsFromDelegation(
          delegation,
        );
      const allIds = Array.from(
        new Set([...beneficiaryIds, delegation.delegatedById].filter(Boolean)),
      ) as number[];
      if (allIds.length === 0) return;
      const users = await this.prisma.client.user.findMany({
        where: { id: { in: allIds }, email: { not: null } },
        select: { email: true },
      });
      const emails = Array.from(
        new Set(users.map((u) => u.email).filter(Boolean)),
      ) as string[];
      if (emails.length === 0) return;
      const start = new Date(delegation.startAt!).toLocaleDateString('fr-FR');
      const end = new Date(delegation.endAt!).toLocaleDateString('fr-FR');
      await this.emailService.send({
        to: emails,
        subject: `Nouvelle délégation pour ${taskNames.length} tâches`,
        text: `Bonjour,\n\nUne délégation vous a été attribuée pour les tâches suivantes, du ${start} au ${end} :\n${taskNames.map((name) => `- ${name}`).join('\n')}\n${delegation.reason ? `\nMotif: ${delegation.reason}\n` : ''}\nCordialement,\nTaskmaster.`,
      });
    } catch (error) {
      console.error('Failed to send delegation notifications:', error);
    }
  }

  private async notifyDelegationCreated(delegation: any) {
    try {
      const beneficiaryIds =
        await this.beneficiaryResolver.resolveBeneficiaryUserIdsFromDelegation(
          delegation,
        );
      const allIds = Array.from(
        new Set([...beneficiaryIds, delegation.delegatedById].filter(Boolean)),
      );

      if (allIds.length === 0) return;

      const usersToNotify = await this.prisma.client.user.findMany({
        where: { id: { in: allIds }, email: { not: null } },
        select: { email: true },
      });

      const emails = Array.from(
        new Set(usersToNotify.map((u) => u.email).filter(Boolean)),
      ) as string[];
      if (emails.length > 0) {
        const startDateStr = new Date(delegation.startAt).toLocaleDateString(
          'fr-FR',
        );
        const endDateStr = new Date(delegation.endAt).toLocaleDateString(
          'fr-FR',
        );
        await this.emailService.send({
          to: emails,
          subject: `Nouvelle délégation pour la Tâche #${delegation.taskId}`,
          text: `Bonjour,\n\nUne nouvelle délégation vous a été attribuée pour la Tâche #${delegation.taskId}.\nElle est valable du ${startDateStr} au ${endDateStr}.\n${delegation.reason ? `Motif: ${delegation.reason}` : ''}\n\nCordialement,\nTaskmaster.`,
        });
      }
    } catch (error) {
      console.error('Failed to send delegation notifications:', error);
    }
  }

  async findAll(taskId: number) {
    await this.assertTaskReachable(taskId);
    return this.prisma.client.taskDelegation.findMany({
      where: { taskId },
      orderBy: { startAt: 'desc' },
      include: {
        delegatedBy: {
          select: { id: true, username: true, fullname: true, email: true },
        },
        targetUsers: {
          include: {
            user: {
              select: { id: true, username: true, fullname: true, email: true },
            },
          },
        },
        targetGroups: {
          include: {
            group: {
              select: { id: true, name: true },
            },
          },
        },
      },
    });
  }

  async update(
    taskId: number,
    id: number,
    dto: UpdateDelegationDto,
    adminId: number,
  ) {
    const siteId = await this.assertTaskReachable(taskId);
    const existing = await this.prisma.client.taskDelegation.findUnique({
      where: { id },
      include: { targetUsers: true, targetGroups: true },
    });

    if (!existing || existing.taskId !== taskId) {
      throw new NotFoundException(
        `TaskDelegation ${id} not found for task ${taskId}`,
      );
    }

    if (dto.startAt && dto.endAt) {
      if (new Date(dto.startAt) >= new Date(dto.endAt)) {
        throw new BadRequestException('startAt must be before endAt');
      }
    } else if (dto.startAt) {
      if (new Date(dto.startAt) >= existing.endAt!) {
        throw new BadRequestException('startAt must be before existing endAt');
      }
    } else if (dto.endAt) {
      if (existing.startAt! >= new Date(dto.endAt)) {
        throw new BadRequestException('existing startAt must be before endAt');
      }
    }

    // Validate targets
    const finalUserCounts =
      dto.targetUserIds !== undefined
        ? dto.targetUserIds.length
        : existing.targetUsers.length;
    const finalGroupCounts =
      dto.targetGroupIds !== undefined
        ? dto.targetGroupIds.length
        : existing.targetGroups.length;

    if (finalUserCounts === 0 && finalGroupCounts === 0) {
      throw new BadRequestException(
        'Au moins une cible (utilisateur ou groupe) doit être définie pour la délégation.',
      );
    }

    await assertOfSite(this.prisma.client, siteId, {
      userIds: dto.targetUserIds?.filter(
        (userId) => !existing.targetUsers.some((t) => t.userId === userId),
      ),
      groupIds: dto.targetGroupIds?.filter(
        (groupId) => !existing.targetGroups.some((t) => t.groupId === groupId),
      ),
    });

    // Calculate new targets if provided, otherwise keep existing logic for update.
    // If targets are updated, we need to completely replace them.
    const updateData: Prisma.TaskDelegationUpdateInput = {};
    if (dto.startAt) updateData.startAt = new Date(dto.startAt);
    if (dto.endAt) updateData.endAt = new Date(dto.endAt);
    if (dto.reason !== undefined) updateData.reason = dto.reason;

    try {
      // Dates sent unchanged leave an older overlap alone.
      const startAt = dto.startAt ? new Date(dto.startAt) : existing.startAt;
      const endAt = dto.endAt ? new Date(dto.endAt) : existing.endAt;
      const moved =
        startAt?.getTime() !== existing.startAt?.getTime() ||
        endAt?.getTime() !== existing.endAt?.getTime();

      const txResult = await this.prisma.client.$transaction(async (tx) => {
        if (moved && startAt && endAt) {
          await this.assertPeriodFree(tx, taskId, { startAt, endAt }, id);
        }
        await tx.taskDelegation.update({
          where: { id },
          data: {
            startAt: dto.startAt ? new Date(dto.startAt) : undefined,
            endAt: dto.endAt ? new Date(dto.endAt) : undefined,
            reason: dto.reason,
          },
        });

        if (dto.targetUserIds !== undefined) {
          await tx.taskDelegationTargetUser.deleteMany({
            where: { delegationId: id },
          });
          if (dto.targetUserIds.length > 0) {
            await tx.taskDelegationTargetUser.createMany({
              data: dto.targetUserIds.map((userId) => ({
                delegationId: id,
                userId,
              })),
            });
          }
        }

        if (dto.targetGroupIds !== undefined) {
          await tx.taskDelegationTargetGroup.deleteMany({
            where: { delegationId: id },
          });
          if (dto.targetGroupIds.length > 0) {
            await tx.taskDelegationTargetGroup.createMany({
              data: dto.targetGroupIds.map((groupId) => ({
                delegationId: id,
                groupId,
              })),
            });
          }
        }

        return tx.taskDelegation.findUnique({
          where: { id },
          include: {
            targetUsers: {
              include: { user: { select: { id: true, username: true } } },
            },
            targetGroups: {
              include: { group: { select: { id: true, name: true } } },
            },
          },
        });
      });

      await this.auditService.log({
        action: AuditAction.DELEGATION_UPDATED,
        actorId: adminId,
        target: `Task:${taskId}`,
        category: AuditCategory.TASK,
        details: {
          delegationId: id,
          changes: dto,
        },
      });
      return txResult;
    } catch (error) {
      if (error?.message?.includes('no_overlapping_delegations')) {
        throw new ConflictException(
          'Une délégation existe déjà sur cette période pour cette tâche.',
        );
      }
      throw error;
    }
  }

  async remove(
    taskId: number,
    id: number,
    adminId: number,
    _adminUsername: string,
  ) {
    await this.assertTaskReachable(taskId);
    const existing = await this.prisma.client.taskDelegation.findUnique({
      where: { id },
    });

    if (!existing || existing.taskId !== taskId) {
      throw new NotFoundException(
        `TaskDelegation ${id} not found for task ${taskId}`,
      );
    }

    const deleted = await this.prisma.client.taskDelegation.delete({
      where: { id },
    });

    await this.auditService.log({
      action: AuditAction.DELEGATION_REVOKED,
      actorId: adminId,
      target: `Task:${taskId}`,
      category: AuditCategory.TASK,
      details: {
        delegationId: id,
        reason: `Delegation for task ${taskId} removed.`,
      },
    });

    return deleted;
  }
}
