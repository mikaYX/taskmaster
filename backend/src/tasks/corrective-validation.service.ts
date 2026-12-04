import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma';
import { NotificationsService } from '../notifications/notifications.service';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import {
  activeMembers,
  assertValidator,
  validatorUsersWhere,
  ValidatorChoice,
} from './corrective-validator';
import type {
  RejectActionDto,
  SubmitActionDto,
} from './dto/corrective-validation.dto';
import { assertExecutionSite, isExecutionManager } from './execution-access';
import { historyWith } from './corrective-history';

const person = { id: true, username: true, fullname: true } as const;

/**
 * Corrective actions that need an approval: OPEN → PENDING → CLOSED, a refusal sending
 * them back to OPEN. The failed occurrence itself is never changed.
 */
@Injectable()
export class CorrectiveValidationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Who can be chosen as validator on a site. */
  async candidates(siteId: number) {
    const [users, groups] = await Promise.all([
      this.prisma.client.user.findMany({
        where: validatorUsersWhere(siteId),
        select: person,
        orderBy: { username: 'asc' },
      }),
      this.prisma.client.group.findMany({
        where: { deletedAt: null, siteId },
        select: {
          id: true,
          name: true,
          _count: { select: { members: { where: activeMembers() } } },
        },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      users,
      // A team nobody belongs to would leave the action waiting for ever.
      groups: groups
        .filter(({ _count }) => _count.members > 0)
        .map(({ _count, ...group }) => ({
          ...group,
          memberCount: _count.members,
        })),
    };
  }

  private async task(taskId: number, user: JwtPayload) {
    if (user.role === 'GUEST') throw new ForbiddenException();
    const task = await this.prisma.client.task.findFirst({
      where: { id: taskId, deletedAt: null, ...this.prisma.buildSiteFilter() },
      select: { id: true, siteId: true },
    });
    if (!task) throw new NotFoundException('Task not found');
    assertExecutionSite(this.prisma, task.siteId, user.role);
    return task;
  }

  /** Candidates for the current site, to configure a task that does not exist yet. */
  async siteCandidates(user: JwtPayload) {
    const siteId = this.prisma.getCurrentSiteId();
    if (!isExecutionManager(user.role)) throw new ForbiddenException();
    if (!siteId) return { users: [], groups: [] };
    assertExecutionSite(this.prisma, siteId, user.role);
    return this.candidates(siteId);
  }

  /** Candidates and the validator the task imposes, if any. */
  async taskValidation(taskId: number, user: JwtPayload) {
    const task = await this.task(taskId, user);
    const [candidates, imposed] = await Promise.all([
      this.candidates(task.siteId),
      this.prisma.client.taskActionValidation.findUnique({
        where: { taskId },
        include: {
          validator: { select: person },
          validatorGroup: { select: { id: true, name: true } },
        },
      }),
    ]);
    return {
      ...candidates,
      imposed: imposed && {
        validatorId: imposed.validatorId,
        validatorGroupId: imposed.validatorGroupId,
        name:
          imposed.validatorGroup?.name ??
          (imposed.validator?.fullname || imposed.validator?.username) ??
          null,
      },
    };
  }

  /** Imposes a validator on the task; an empty choice lifts the obligation. */
  async saveTaskValidation(
    taskId: number,
    choice: ValidatorChoice,
    user: JwtPayload,
  ) {
    if (!isExecutionManager(user.role)) throw new ForbiddenException();
    const task = await this.task(taskId, user);
    if (!choice.validatorId && !choice.validatorGroupId) {
      await this.prisma.client.taskActionValidation.deleteMany({
        where: { taskId },
      });
      return { enabled: false };
    }
    await assertValidator(this.prisma, task.siteId, choice);
    const data = {
      validatorId: choice.validatorId ?? null,
      validatorGroupId: choice.validatorGroupId ?? null,
    };
    await this.prisma.client.taskActionValidation.upsert({
      where: { taskId },
      create: { taskId, ...data },
      update: data,
    });
    return { enabled: true };
  }

  private async action(id: number, user: JwtPayload) {
    if (user.role === 'GUEST') throw new ForbiddenException();
    const sites =
      user.role === 'SUPER_ADMIN'
        ? {}
        : { siteId: { in: this.prisma.getUserSiteIds() } };
    const mine = { members: { where: { userId: user.sub } } };
    const action = await this.prisma.client.correctiveAction.findFirst({
      where: {
        id,
        task: { ...sites, ...this.prisma.buildSiteFilter(), deletedAt: null },
      },
      include: {
        task: { select: { siteId: true } },
        assigneeGroup: { select: mine },
        validatorGroup: { select: { deletedAt: true, ...mine } },
      },
    });
    if (!action) throw new NotFoundException('Corrective action not found');
    if (!action.needsValidation) {
      throw new BadRequestException('This action needs no validation');
    }
    const isAssignee =
      action.assigneeId === user.sub || !!action.assigneeGroup?.members.length;
    const isValidator =
      action.validatorId === user.sub ||
      (!action.validatorGroup?.deletedAt &&
        !!action.validatorGroup?.members.length);
    return { action, isAssignee, isValidator };
  }

  /** Writes only if nobody changed the action meanwhile (two validators, double click). */
  private async transition(
    action: { id: number; state: string; updatedAt: Date },
    data: Prisma.CorrectiveActionUncheckedUpdateManyInput,
  ) {
    const { count } = await this.prisma.client.correctiveAction.updateMany({
      where: {
        id: action.id,
        state: action.state,
        updatedAt: action.updatedAt,
      },
      data,
    });
    if (!count) {
      throw new ConflictException('This action has just changed, reload it');
    }
    return { id: action.id };
  }

  async submit(id: number, dto: SubmitActionDto, user: JwtPayload) {
    const { action, isAssignee } = await this.action(id, user);
    if (!isAssignee && !isExecutionManager(user.role)) {
      throw new ForbiddenException(
        'Only the assignee, a member of the assigned team or a manager can submit this action',
      );
    }
    if (action.state !== 'OPEN') {
      throw new BadRequestException('Only an open action can be submitted');
    }
    const result = await this.transition(action, {
      state: 'PENDING',
      resolution: dto.resolution,
      submittedById: user.sub,
      history: await historyWith(this.prisma, action.history, user, {
        event: 'SUBMITTED',
        comment: dto.resolution,
      }),
    });
    this.notifications.notifyActionValidation(id, 'SUBMITTED', user.sub);
    return result;
  }

  private async pending(id: number, user: JwtPayload) {
    const { action, isValidator } = await this.action(id, user);
    if (!isValidator) {
      throw new ForbiddenException('Only the validator can decide');
    }
    if (action.submittedById === user.sub) {
      throw new ForbiddenException('You cannot validate your own submission');
    }
    if (action.state !== 'PENDING') {
      throw new BadRequestException('This action is not awaiting validation');
    }
    return action;
  }

  async approve(id: number, user: JwtPayload) {
    const action = await this.pending(id, user);
    return this.transition(action, {
      state: 'CLOSED',
      closedAt: new Date(),
      history: await historyWith(this.prisma, action.history, user, {
        event: 'APPROVED',
      }),
    });
  }

  async reject(id: number, dto: RejectActionDto, user: JwtPayload) {
    const action = await this.pending(id, user);
    const change: Prisma.CorrectiveActionUncheckedUpdateManyInput = {};
    if (dto.title) change.title = dto.title;
    if (dto.dueDate !== undefined) {
      change.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    }
    if (dto.assigneeId || dto.assigneeGroupId) {
      await this.assertAssignee(action.task.siteId, dto);
      if (dto.assigneeId)
        await this.assertCanStillValidate(action, dto.assigneeId);
      change.assigneeId = dto.assigneeId ?? null;
      change.assigneeGroupId = dto.assigneeGroupId ?? null;
    }
    const result = await this.transition(action, {
      ...change,
      state: 'OPEN',
      submittedById: null,
      history: await historyWith(this.prisma, action.history, user, {
        event: 'REJECTED',
        comment: dto.reason,
      }),
    });
    this.notifications.notifyActionValidation(id, 'REJECTED', user.sub);
    return result;
  }

  /** Handing the action to its only possible validator would block it. */
  private async assertCanStillValidate(
    action: {
      validatorId: number | null;
      validatorGroupId: number | null;
      task: { siteId: number };
    },
    assigneeId: number,
  ) {
    if (action.validatorId === assigneeId) {
      throw new BadRequestException(
        'The validator must differ from the person or team doing the action',
      );
    }
    if (action.validatorGroupId) {
      await assertValidator(
        this.prisma,
        action.task.siteId,
        { validatorGroupId: action.validatorGroupId },
        assigneeId,
      );
    }
  }

  private async assertAssignee(
    siteId: number,
    { assigneeId, assigneeGroupId }: RejectActionDto,
  ) {
    if (assigneeId && assigneeGroupId) {
      throw new BadRequestException(
        'Assign a corrective action to a person or a team, not both',
      );
    }
    const found = assigneeId
      ? await this.prisma.client.user.findFirst({
          where: {
            id: assigneeId,
            deletedAt: null,
            role: { not: 'GUEST' },
            sites: { some: { siteId } },
          },
          select: { id: true },
        })
      : await this.prisma.client.group.findFirst({
          where: { id: assigneeGroupId, siteId, deletedAt: null },
          select: { id: true },
        });
    if (!found) {
      throw new BadRequestException('Assignee must belong to the task site');
    }
  }

  /** Replaces a validator who left, or who cannot approve their own submission. */
  async setValidator(id: number, choice: ValidatorChoice, user: JwtPayload) {
    if (!isExecutionManager(user.role)) throw new ForbiddenException();
    const { action } = await this.action(id, user);
    if (action.state === 'CLOSED') {
      throw new BadRequestException('This action is already closed');
    }
    await assertValidator(
      this.prisma,
      action.task.siteId,
      choice,
      action.assigneeId,
    );
    const result = await this.transition(action, {
      validatorId: choice.validatorId ?? null,
      validatorGroupId: choice.validatorGroupId ?? null,
    });
    if (action.state === 'PENDING') {
      this.notifications.notifyActionValidation(id, 'SUBMITTED', user.sub);
    }
    return result;
  }

  /** The lists needed to refuse an action (new assignee) or to change its validator. */
  async options(id: number, user: JwtPayload) {
    const { action, isValidator } = await this.action(id, user);
    if (!isValidator && !isExecutionManager(user.role)) {
      throw new ForbiddenException();
    }
    const siteId = action.task.siteId;
    const [validators, users, groups] = await Promise.all([
      this.candidates(siteId),
      this.prisma.client.user.findMany({
        where: {
          deletedAt: null,
          role: { not: 'GUEST' },
          sites: { some: { siteId } },
        },
        select: person,
        orderBy: { username: 'asc' },
      }),
      this.prisma.client.group.findMany({
        where: { deletedAt: null, siteId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { validators, assignees: { users, groups } };
  }
}
