import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { createReadStream, promises as fs } from 'fs';
import { basename, join } from 'path';
import { randomUUID } from 'crypto';
import { formatInTimeZone } from 'date-fns-tz';
import { PrismaService } from '../prisma/prisma.service';
import { getTodoAttachmentsDir } from '../config/app-paths';
import { UserNotificationsService } from '../notifications/user-notifications.service';
import {
  NotificationsService,
  TODO_CHANNELS_SETTING,
} from '../notifications/notifications.service';
import { EmailService } from '../email/email.service';
import { SettingsService } from '../settings/settings.service';
import { resolveEmailLogoUrl } from '../users/credentials-email.template';
import {
  formatTodoDue,
  renderTodoEmail,
  TodoEmailReason,
} from './todo-email.template';
import { todoLink } from './todo-link';
import { TodoActor } from './todo-actor.service';
import {
  CreateTodoCommentDto,
  UpdateTodoCommentDto,
} from './dto/todo-extras.dto';
import { CreateTodoDto } from './dto/create-todo.dto';
import { UpdateTodoDto } from './dto/update-todo.dto';
import { Prisma, Todo, TodoScope } from '@prisma/client';

const USER_BRIEF = {
  select: { id: true, username: true, fullname: true, avatarUrl: true },
};

/** Who ticked the todo, who is in charge, its site, and how much is attached. */
const TODO_INCLUDE = {
  completedBy: USER_BRIEF,
  assignee: USER_BRIEF,
  site: { select: { id: true, name: true } },
  _count: { select: { comments: true, attachments: true } },
} satisfies Prisma.TodoInclude;

const COMMENT_INCLUDE = {
  user: USER_BRIEF,
  mentions: {
    include: {
      user: { select: { id: true, username: true, fullname: true } },
      group: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.TodoCommentInclude;

// Postgres sorts enums in declaration order, so 'desc' puts URGENT first.
// Inside a priority, the manual order (drag and drop) comes before the due date.
const TODO_ORDER: Prisma.TodoOrderByWithRelationInput[] = [
  { isCompleted: 'asc' },
  { priority: 'desc' },
  { position: 'asc' },
  { dueDate: { sort: 'asc', nulls: 'last' } },
  { createdAt: 'desc' },
];

const DAY_MS = 24 * 60 * 60 * 1000;
const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
const ATTACHMENTS_PER_TODO = 10;
const HISTORY_PAGE = 30;
const TRASH_PAGE = 200;
/** How long a stopping server waits for the announcements still on their way. */
const SHUTDOWN_SEND_MS = 10_000;

/** How long a deleted todo can still be restored. */
export const TRASH_RETENTION_DAYS = 30;

const isManager = (role: string) =>
  role === 'MANAGER' || role === 'ADMIN' || role === 'SUPER_ADMIN';

/** PNG, JPEG, WebP and PDF are recognised by their first bytes, never by the file name. */
export function detectAttachmentType(buffer: Buffer): string | undefined {
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) {
    return 'image/jpeg';
  }
  if (
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return 'image/png';
  }
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return undefined;
}

/** What the admin turned on for the todolist, on top of the bell. */
interface TodoChannels {
  email: boolean;
  push: boolean;
  /** Slack, Teams, Discord, Telegram, webhook: one message for the team. */
  teamIds: number[];
}

const NO_CHANNELS: TodoChannels = { email: false, push: false, teamIds: [] };

@Injectable()
export class TodosService implements OnModuleDestroy {
  private readonly logger = new Logger(TodosService.name);
  /** Announcements still on their way: their request has already been answered. */
  private readonly sending = new Set<Promise<void>>();

  constructor(
    private prisma: PrismaService,
    // Optional so a context without the notifications module (and older specs) still builds.
    @Optional() private readonly inbox?: UserNotificationsService,
    @Optional() private readonly email?: EmailService,
    @Optional() private readonly settings?: SettingsService,
    @Optional() private readonly channels?: NotificationsService,
  ) {}

  // ------------------------------------------------------------------
  // Visibility
  // ------------------------------------------------------------------

  private privateCondition(userId: number): Prisma.TodoWhereInput {
    return { scope: TodoScope.PRIVATE, userId };
  }

  /**
   * Collective todos of every site of the person: those for the whole site, those of
   * their teams, and those they created (handing one to a team keeps it in reach).
   */
  private collectiveCondition(actor: TodoActor): Prisma.TodoWhereInput {
    return {
      scope: TodoScope.COLLECTIVE,
      ...(actor.siteIds === null ? {} : { siteId: { in: actor.siteIds } }),
      OR: [
        { groupId: { in: actor.groupIds } },
        { groupId: null },
        { userId: actor.userId },
      ],
    };
  }

  private visibleTo(
    actor: TodoActor,
    scope?: 'PRIVATE' | 'COLLECTIVE',
  ): Prisma.TodoWhereInput {
    if (scope === 'PRIVATE') return this.privateCondition(actor.userId);
    if (scope === 'COLLECTIVE') return this.collectiveCondition(actor);
    return {
      OR: [
        this.privateCondition(actor.userId),
        this.collectiveCondition(actor),
      ],
    };
  }

  /** The same rule as `visibleTo`, for a todo already loaded. */
  private canSee(
    todo: Pick<Todo, 'scope' | 'userId' | 'siteId' | 'groupId'>,
    actor: TodoActor,
  ) {
    if (todo.scope === TodoScope.PRIVATE) return todo.userId === actor.userId;
    if (actor.siteIds !== null && !actor.siteIds.includes(todo.siteId)) {
      return false;
    }
    return (
      todo.groupId == null ||
      actor.groupIds.includes(todo.groupId) ||
      todo.userId === actor.userId
    );
  }

  async findAll(actor: TodoActor, scope?: 'PRIVATE' | 'COLLECTIVE') {
    const current: Prisma.TodoWhereInput = {
      OR: [
        { isCompleted: false },
        { completedAt: { gte: new Date(Date.now() - DAY_MS) } },
      ],
    };
    const todos = await this.prisma.client.todo.findMany({
      where: {
        AND: [
          { deletedAt: null },
          // A subtask stays as long as its parent is listed, however long ago it was
          // ticked: the progress of the parent counts it.
          { OR: [{ parentId: null, ...current }, { parent: current }] },
          this.visibleTo(actor, scope),
        ],
      },
      orderBy: TODO_ORDER,
      include: TODO_INCLUDE,
    });
    return this.withUnread(todos, actor.userId);
  }

  /** Due dates are stored as UTC midnight of a calendar day: today's, in the app timezone. */
  private async today(now: Date): Promise<Date> {
    const zone =
      (await this.settings?.getRawValue('scheduler.timezone')) ||
      'Europe/Paris';
    return new Date(`${formatInTimeZone(now, zone, 'yyyy-MM-dd')}T00:00:00Z`);
  }

  /** Counters for the badges and the opening reminder: what needs attention now. */
  async summary(
    actor: TodoActor,
    now: Date = new Date(),
    options: { personal?: boolean } = {},
  ) {
    const start = await this.today(now);
    const end = new Date(start.getTime() + DAY_MS);
    const open: Prisma.TodoWhereInput = {
      AND: [
        { deletedAt: null, isCompleted: false, parentId: null },
        this.visibleTo(actor),
        // "My tasks": my own private todos and those assigned to me in person.
        ...(options.personal
          ? [
              {
                OR: [
                  this.privateCondition(actor.userId),
                  { assigneeId: actor.userId },
                ],
              },
            ]
          : []),
      ],
    };
    const [overdue, dueToday, total, mine] = await Promise.all([
      this.prisma.client.todo.count({
        where: { AND: [open, { dueDate: { lt: start } }] },
      }),
      this.prisma.client.todo.count({
        where: { AND: [open, { dueDate: { gte: start, lt: end } }] },
      }),
      this.prisma.client.todo.count({ where: open }),
      this.prisma.client.todo.count({
        where: { AND: [open, { assigneeId: actor.userId }] },
      }),
    ]);
    return { overdue, dueToday, open: total, mine };
  }

  /** Every ticked todo, newest first, searchable: the 24-hour list forgets them. */
  async history(
    actor: TodoActor,
    scope: 'PRIVATE' | 'COLLECTIVE' | undefined,
    options: { search?: string; cursor?: number; take?: number } = {},
  ) {
    const take = Math.min(Math.max(options.take ?? HISTORY_PAGE, 1), 100);
    const search = options.search?.trim();
    const matches = { contains: search, mode: 'insensitive' as const };
    const rows = await this.prisma.client.todo.findMany({
      where: {
        AND: [
          { deletedAt: null, isCompleted: true, parentId: null },
          this.visibleTo(actor, scope),
          ...(search
            ? [{ OR: [{ title: matches }, { description: matches }] }]
            : []),
        ],
      },
      orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      include: TODO_INCLUDE,
    });
    const hasMore = rows.length > take;
    const items = await this.withUnread(
      hasMore ? rows.slice(0, take) : rows,
      actor.userId,
    );
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  private async assertGroupInSite(groupId: number, siteId: number) {
    const group = await this.prisma.client.group.findFirst({
      where: { id: groupId, siteId, deletedAt: null },
      select: { id: true },
    });
    if (!group) {
      throw new NotFoundException(`Group with ID ${groupId} not found`);
    }
  }

  /** Someone in charge must be a real, active member of the site. */
  private async assertAssignee(assigneeId: number, siteId: number) {
    const user = await this.prisma.client.user.findFirst({
      where: {
        id: assigneeId,
        deletedAt: null,
        role: { not: 'GUEST' },
        sites: { some: { siteId } },
      },
      select: { id: true },
    });
    if (!user) {
      throw new BadRequestException(
        'The assignee must be an active member of the site',
      );
    }
  }

  private async isGroupMember(userId: number, groupId: number | null) {
    if (groupId === null) return true;
    const membership = await this.prisma.client.userGroupMembership.findFirst({
      where: { userId, groupId },
      select: { userId: true },
    });
    return membership !== null;
  }

  /**
   * A member of the todo's group (or anyone, for a site-wide todo) may tick it, take it
   * or let it go: nothing else.
   */
  private async canMemberEditCollective(
    todo: { groupId: number | null; assigneeId: number | null },
    dto: UpdateTodoDto,
    userId: number,
  ) {
    const keys = Object.keys(dto).filter(
      (k) =>
        k !== 'completeSubtasks' && dto[k as keyof UpdateTodoDto] !== undefined,
    );
    if (keys.length !== 1) return false;
    if (keys[0] === 'assigneeId') {
      const takes =
        dto.assigneeId === userId &&
        (todo.assigneeId === null || todo.assigneeId === userId);
      const releases = dto.assigneeId === null && todo.assigneeId === userId;
      if (!takes && !releases) return false;
    } else if (keys[0] !== 'isCompleted') {
      return false;
    }
    return this.isGroupMember(userId, todo.groupId);
  }

  /** The groups this person leads. */
  private async ledGroupIds(userId: number): Promise<number[]> {
    const rows = await this.prisma.client.userGroupMembership.findMany({
      where: { userId, isLead: true, group: { deletedAt: null } },
      select: { groupId: true },
    });
    return rows.map((row) => row.groupId);
  }

  /**
   * A lead of a team may hand its todos out: one that is assigned to the team, or to the
   * lead in person, goes to a member of a team they lead, or back to the team. Nothing
   * else about the todo may change in the same call.
   */
  private async canLeadDispatch(
    todo: { groupId: number | null; assigneeId: number | null },
    dto: UpdateTodoDto,
    userId: number,
  ) {
    const keys = Object.keys(dto).filter(
      (k) => dto[k as keyof UpdateTodoDto] !== undefined,
    );
    if (
      keys.length === 0 ||
      !keys.every((k) => k === 'assigneeId' || k === 'groupId')
    ) {
      return false;
    }
    const led = await this.ledGroupIds(userId);
    if (led.length === 0) return false;

    const holdsIt =
      todo.assigneeId === userId ||
      (todo.groupId !== null && led.includes(todo.groupId));
    if (!holdsIt) return false;

    // Where the todo ends up: the team named now, else the one it already has.
    const team = dto.groupId !== undefined ? dto.groupId : todo.groupId;
    if (team !== null && !led.includes(team)) return false;
    if (dto.assigneeId != null) {
      const member = await this.prisma.client.userGroupMembership.count({
        where: {
          userId: dto.assigneeId,
          groupId: team !== null ? team : { in: led },
        },
      });
      if (member === 0) return false;
    }
    return true;
  }

  /** The teams this person belongs to, with their members: what a member creates todos for. */
  async teamTargets(actor: TodoActor) {
    const groups = await this.prisma.client.group.findMany({
      where: {
        id: { in: actor.groupIds },
        deletedAt: null,
        ...(actor.siteIds === null ? {} : { siteId: { in: actor.siteIds } }),
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        siteId: true,
        members: {
          where: { user: { deletedAt: null, role: { not: 'GUEST' } } },
          select: { user: USER_BRIEF },
        },
      },
    });
    return groups.map((group) => ({
      id: group.id,
      name: group.name,
      siteId: group.siteId,
      memberCount: group.members.length,
      members: group.members.map((m) => m.user),
    }));
  }

  /** The teams this person leads, with their members: what they can hand todos out to. */
  async dispatchTargets(userId: number) {
    const rows = await this.prisma.client.userGroupMembership.findMany({
      where: { userId, isLead: true, group: { deletedAt: null } },
      select: {
        group: {
          select: {
            id: true,
            name: true,
            siteId: true,
            members: {
              where: { user: { deletedAt: null } },
              select: {
                user: USER_BRIEF,
              },
            },
          },
        },
      },
    });
    return rows.map(({ group }) => ({
      id: group.id,
      name: group.name,
      siteId: group.siteId,
      memberCount: group.members.length,
      members: group.members.map((m) => m.user),
    }));
  }

  /**
   * The todo, if this person is allowed to see it (same rule as the lists) and it is not
   * in the trash. Same error in every case: don't leak IDs.
   */
  private async findVisible(id: number, actor: TodoActor) {
    const todo = await this.prisma.client.todo.findUnique({ where: { id } });
    if (!todo || todo.deletedAt || !this.canSee(todo, actor)) {
      throw new NotFoundException(`Todo with ID ${id} not found`);
    }
    return todo;
  }

  /**
   * A member who created a collective todo for their team looks after it, as a manager
   * would: the team is the whole audience, so nothing leaves it.
   */
  private ownsTeamTodo(
    todo: Pick<Todo, 'scope' | 'userId' | 'groupId'>,
    actor: TodoActor,
  ) {
    return (
      todo.scope === TodoScope.COLLECTIVE &&
      todo.userId === actor.userId &&
      todo.groupId !== null &&
      actor.groupIds.includes(todo.groupId)
    );
  }

  /** What the creator of a team todo may change: not its scope or site, never "whole site". */
  private async canOwnerEditTeamTodo(
    todo: Todo,
    dto: UpdateTodoDto,
    actor: TodoActor,
  ) {
    if (!this.ownsTeamTodo(todo, actor)) return false;
    if (dto.scope !== undefined && dto.scope !== todo.scope) return false;
    if (dto.siteId !== undefined && dto.siteId !== todo.siteId) return false;
    if (
      dto.groupId !== undefined &&
      (dto.groupId === null || !actor.groupIds.includes(dto.groupId))
    ) {
      return false;
    }
    if (dto.groupId !== undefined || dto.assigneeId !== undefined) {
      const assignee =
        dto.assigneeId !== undefined ? dto.assigneeId : todo.assigneeId;
      const team = dto.groupId ?? todo.groupId;
      if (assignee !== null && !(await this.isGroupMember(assignee, team))) {
        return false;
      }
    }
    return true;
  }

  /** A member creates collective todos for their own teams, and for people of those teams. */
  private async assertCanCreateForTeam(dto: CreateTodoDto, actor: TodoActor) {
    if (dto.groupId == null || !actor.groupIds.includes(dto.groupId)) {
      throw new ForbiddenException(
        'You can create collective todos for your own teams only',
      );
    }
    if (
      dto.assigneeId != null &&
      !(await this.isGroupMember(dto.assigneeId, dto.groupId))
    ) {
      throw new ForbiddenException('The person in charge must be in the team');
    }
  }

  /** Private todos belong to their owner; collective ones to managers, or their team creator. */
  private assertCanManage(
    todo: Pick<Todo, 'scope' | 'userId' | 'groupId'>,
    actor: TodoActor,
  ) {
    if (todo.scope === TodoScope.PRIVATE && todo.userId !== actor.userId) {
      throw new ForbiddenException(
        'You can only change your own private todos',
      );
    }
    if (
      todo.scope === TodoScope.COLLECTIVE &&
      !isManager(actor.role) &&
      !this.ownsTeamTodo(todo, actor)
    ) {
      throw new ForbiddenException(
        'You need MANAGER or above role to change collective todos',
      );
    }
  }

  private async displayName(userId: number): Promise<string> {
    const user = await this.prisma.client.user.findUnique({
      where: { id: userId },
      select: { username: true, fullname: true },
    });
    return user?.fullname || user?.username || '?';
  }

  /** The channels picked in the todolist settings that are still enabled. */
  private async todoChannels(): Promise<TodoChannels> {
    if (!this.settings) return NO_CHANNELS;
    const ids = await this.settings.getRawValue(TODO_CHANNELS_SETTING);
    if (!Array.isArray(ids) || ids.length === 0) return NO_CHANNELS;
    const rows = await this.prisma.client.notificationChannel.findMany({
      where: { id: { in: ids }, enabled: true },
      select: { id: true, type: true },
    });
    return {
      email: rows.some((row) => row.type === 'EMAIL'),
      push: rows.some((row) => row.type === 'PUSH'),
      teamIds: rows
        .filter((row) => row.type !== 'EMAIL' && row.type !== 'PUSH')
        .map((row) => row.id),
    };
  }

  /**
   * Bell entry for one person, and a browser pop-up when the admin turned push on for
   * the todolist and the person did not opt out.
   */
  private async tell(
    userId: number,
    notification: {
      type: string;
      title: string;
      body?: string;
      /** The todo (and comment) the bell entry opens; without it the entry opens the list. */
      todoId?: number;
      commentId?: number;
    },
    channels?: TodoChannels,
  ) {
    if (!this.inbox) return;
    const allowed = channels ?? (await this.todoChannels());
    let push = false;
    if (allowed.push) {
      const prefs = await this.prisma.client.user.findUnique({
        where: { id: userId },
        select: { todoReminderPush: true },
      });
      push = prefs?.todoReminderPush ?? false;
    }
    const { todoId, commentId, ...entry } = notification;
    await this.inbox.notify(
      userId,
      { ...entry, url: todoLink(todoId, commentId) },
      { push },
    );
  }

  // ------------------------------------------------------------------
  // Announcements
  // ------------------------------------------------------------------

  /**
   * Sends without making the caller wait: a slow mail server or webhook must not hold
   * the screen of the person who wrote. A failure is logged, never thrown.
   */
  private inBackground(what: string, send: () => Promise<unknown>): void {
    const sent: Promise<void> = send()
      .then(
        () => undefined,
        (error: unknown) => {
          this.logger.error(
            `${what}: ${error instanceof Error ? error.message : String(error)}`,
          );
        },
      )
      .finally(() => this.sending.delete(sent));
    this.sending.add(sent);
  }

  /** Resolves once nothing is on its way any more. */
  async whenSent(): Promise<void> {
    while (this.sending.size) await Promise.all(this.sending);
  }

  /** Runs before the database closes: what is on its way gets a few seconds to leave. */
  async onModuleDestroy(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.whenSent(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SHUTDOWN_SEND_MS);
      }),
    ]);
    clearTimeout(timer);
    if (this.sending.size) {
      this.logger.warn(
        `Stopping with ${this.sending.size} todo announcement(s) not sent`,
      );
    }
  }

  // ------------------------------------------------------------------
  // Create / update / delete
  // ------------------------------------------------------------------

  async create(dto: CreateTodoDto, actor: TodoActor) {
    if (dto.parentId != null) {
      return this.createSubtask(dto, dto.parentId, actor);
    }
    const { userId } = actor;
    const siteId = this.creationSite(dto.siteId, actor);
    if (dto.scope === TodoScope.COLLECTIVE && !isManager(actor.role)) {
      await this.assertCanCreateForTeam(dto, actor);
    }
    if (dto.groupId != null) {
      await this.assertGroupInSite(dto.groupId, siteId);
    }
    if (dto.assigneeId != null) {
      if (dto.scope !== TodoScope.COLLECTIVE) {
        throw new BadRequestException('Only collective todos can be assigned');
      }
      await this.assertAssignee(dto.assigneeId, siteId);
    }
    const todo = await this.prisma.client.todo.create({
      data: {
        title: dto.title,
        description: dto.description || null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        dueTime: dto.dueTime ?? null,
        remindBeforeMinutes: dto.remindBeforeMinutes ?? null,
        scope: dto.scope,
        priority: dto.priority,
        groupId: dto.groupId,
        assigneeId: dto.assigneeId ?? null,
        userId,
        siteId,
        ...(dto.subtasks?.length
          ? {
              subtasks: {
                create: dto.subtasks.map((title, index) => ({
                  title,
                  position: index + 1,
                  scope: dto.scope,
                  groupId: dto.groupId,
                  userId,
                  siteId,
                })),
              },
            }
          : {}),
      },
      include: TODO_INCLUDE,
    });
    if (todo.scope === TodoScope.COLLECTIVE) {
      this.inBackground(`Could not announce todo ${todo.id}`, () =>
        this.announceCreated(todo, userId),
      );
    }
    return todo;
  }

  /** The site asked for, when the person may use it, else the one they work on. */
  private creationSite(asked: number | undefined, actor: TodoActor): number {
    if (
      asked !== undefined &&
      actor.siteIds !== null &&
      !actor.siteIds.includes(asked)
    ) {
      throw new NotFoundException(`Site with ID ${asked} not found`);
    }
    const siteId = asked ?? actor.siteId;
    if (siteId === undefined) {
      throw new BadRequestException('Choose a site for this todo');
    }
    return siteId;
  }

  /**
   * Who hears about a new collective todo: the person in charge, else the members of its
   * group who did not opt out. A todo for the whole site with nobody in charge stays quiet
   * in the bell. Team channels picked by the admin get one message either way.
   */
  private async announceCreated(todo: Todo, actorId: number) {
    try {
      const channels = await this.todoChannels();
      await this.broadcast(
        'Nouvelle tâche collective',
        todo,
        actorId,
        channels,
      );
      if (todo.assigneeId !== null) {
        if (todo.assigneeId !== actorId) {
          await this.notifyAssigned(todo.assigneeId, todo, actorId, channels);
        }
        return;
      }
      await this.notifyTeam(todo, actorId, channels, {
        type: 'todo.created',
        title: 'Nouvelle tâche collective',
        verb: 'a ajouté',
      });
    } catch (error) {
      this.logger.error(
        `Could not announce todo ${todo.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Tells every member of the todo's group (but who acted) who did not opt out: the team
   * handles the todo among themselves, so all of them need to know.
   */
  private async notifyTeam(
    todo: Todo,
    actorId: number,
    channels: TodoChannels,
    event: { type: string; title: string; verb: string },
  ) {
    if (todo.groupId === null) return;
    const members = await this.prisma.client.userGroupMembership.findMany({
      where: {
        groupId: todo.groupId,
        userId: { not: actorId },
        user: { deletedAt: null, todoReminderCollective: true },
      },
      select: { userId: true },
    });
    const who = await this.displayName(actorId);
    for (const { userId } of members) {
      await this.tell(
        userId,
        {
          type: event.type,
          title: event.title,
          body: `${who} ${event.verb} : ${todo.title}`,
          todoId: todo.id,
        },
        channels,
      );
      if (channels.email) await this.mail('CREATED', userId, todo, actorId);
    }
  }

  private async notifyAssigned(
    assigneeId: number,
    todo: Todo,
    actorId: number,
    channels: TodoChannels,
  ) {
    await this.tell(
      assigneeId,
      {
        type: 'todo.assigned',
        title: 'Tâche assignée',
        body: `${await this.displayName(actorId)} vous a confié : ${todo.title}`,
        todoId: todo.id,
      },
      channels,
    );
    if (channels.email) await this.mail('ASSIGNED', assigneeId, todo, actorId);
  }

  /** One message on the team channels (Slack, Teams...) the admin picked. */
  private async broadcast(
    subject: string,
    todo: Todo,
    actorId: number,
    channels: TodoChannels,
  ) {
    if (!this.channels || channels.teamIds.length === 0) return;
    const [actor, assignee, group] = await Promise.all([
      this.displayName(actorId),
      todo.assigneeId === null ? null : this.displayName(todo.assigneeId),
      todo.groupId === null
        ? null
        : this.prisma.client.group.findUnique({
            where: { id: todo.groupId },
            select: { name: true },
          }),
    ]);
    const due = formatTodoDue(todo.dueDate, todo.dueTime);
    await this.channels.broadcast(channels.teamIds, subject, [
      { label: 'Tâche', value: todo.title },
      { label: 'Par', value: actor },
      ...(assignee ? [{ label: 'Responsable', value: assignee }] : []),
      ...(group ? [{ label: 'Équipe', value: group.name }] : []),
      ...(due ? [{ label: 'Échéance', value: due }] : []),
    ]);
  }

  /** Styled email for one person; a missing address or disabled email is not an error. */
  private async mail(
    reason: TodoEmailReason,
    userId: number,
    todo: Todo,
    actorId: number,
    extra: { excerpt?: string; commentId?: number } = {},
  ) {
    if (!this.email || !this.settings) return;
    try {
      const person = await this.prisma.client.user.findUnique({
        where: { id: userId },
        select: { email: true, fullname: true, username: true },
      });
      if (!person?.email) {
        this.logger.warn(`Todo email to user ${userId} skipped: no address`);
        return;
      }
      const [appTitle, logo, group] = await Promise.all([
        this.settings.getRawValue('app.title'),
        this.settings.getRawValue('app.logoUrl'),
        todo.groupId === null
          ? null
          : this.prisma.client.group.findUnique({
              where: { id: todo.groupId },
              select: { name: true },
            }),
      ]);
      const base = (process.env.FRONTEND_URL || process.env.BACKEND_URL || '')
        .trim()
        .replace(/\/+$/, '');
      const mail = renderTodoEmail({
        reason,
        name: person.fullname || person.username,
        actor: await this.displayName(actorId),
        title: todo.title,
        description: todo.description,
        due: formatTodoDue(todo.dueDate, todo.dueTime),
        priority: todo.priority,
        groupName: group?.name,
        appTitle: appTitle || 'Taskmaster',
        excerpt: extra.excerpt,
        todosUrl: base
          ? `${base}${todoLink(todo.id, extra.commentId)}`
          : undefined,
        logoUrl: resolveEmailLogoUrl(logo, base) ?? undefined,
      });
      await this.email.send({
        to: person.email,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
      });
    } catch (error) {
      this.logger.warn(
        `Todo email to user ${userId} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Subtasks stay on one level and follow their parent's scope, owner and group. */
  private async createSubtask(
    dto: CreateTodoDto,
    parentId: number,
    actor: TodoActor,
  ) {
    const parent = await this.findVisible(parentId, actor);
    if (parent.parentId !== null) {
      throw new BadRequestException('A subtask cannot have subtasks');
    }
    this.assertCanManage(parent, actor);
    const last = await this.prisma.client.todo.aggregate({
      where: { parentId },
      _max: { position: true },
    });

    await this.reopenParent(parent.isCompleted ? parent.id : null);
    return this.prisma.client.todo.create({
      data: {
        title: dto.title,
        description: dto.description || null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        dueTime: dto.dueTime ?? null,
        remindBeforeMinutes: dto.remindBeforeMinutes ?? null,
        priority: dto.priority,
        scope: parent.scope,
        groupId: parent.groupId,
        parentId: parent.id,
        userId: parent.userId,
        siteId: parent.siteId,
        // New ones go last, in the order they are typed.
        position: (last._max.position ?? 0) + 1,
      },
      include: TODO_INCLUDE,
    });
  }

  async update(id: number, dto: UpdateTodoDto, actor: TodoActor) {
    const { userId } = actor;
    const todo = await this.findVisible(id, actor);
    const { scope, siteId } = this.destination(todo, dto, actor);
    const moves = siteId !== todo.siteId;
    // The team and the person in charge belong to the site the todo leaves.
    const groupId = moves ? (dto.groupId ?? null) : dto.groupId;
    const assigneeId = moves ? (dto.assigneeId ?? null) : dto.assigneeId;

    if (groupId != null) {
      await this.assertGroupInSite(groupId, siteId);
    }

    if (
      todo.scope === TodoScope.COLLECTIVE &&
      !isManager(actor.role) &&
      !(await this.canMemberEditCollective(todo, dto, userId)) &&
      !(await this.canLeadDispatch(todo, dto, userId)) &&
      !(await this.canOwnerEditTeamTodo(todo, dto, actor))
    ) {
      throw new ForbiddenException(
        'You need MANAGER or above role to update collective todos',
      );
    }

    if (todo.parentId !== null && dto.groupId !== undefined) {
      throw new BadRequestException(
        'A subtask follows the group of its parent',
      );
    }
    if (dto.assigneeId !== undefined) {
      if (scope !== TodoScope.COLLECTIVE || todo.parentId !== null) {
        throw new BadRequestException('Only collective todos can be assigned');
      }
      if (dto.assigneeId !== null) {
        await this.assertAssignee(dto.assigneeId, siteId);
      }
    }

    const updateData: Prisma.TodoUncheckedUpdateInput = {
      title: dto.title,
      priority: dto.priority,
      description:
        dto.description !== undefined ? dto.description || null : undefined,
      groupId,
      assigneeId,
    };
    const shares = scope !== todo.scope;
    if (shares) updateData.scope = scope;
    if (moves) updateData.siteId = siteId;

    if (dto.dueDate !== undefined) {
      updateData.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    }
    if (dto.dueTime !== undefined) updateData.dueTime = dto.dueTime;
    if (dto.remindBeforeMinutes !== undefined) {
      updateData.remindBeforeMinutes = dto.remindBeforeMinutes;
    }
    if (
      dto.dueDate !== undefined ||
      dto.dueTime !== undefined ||
      dto.remindBeforeMinutes !== undefined
    ) {
      // A new date, time or lead time deserves a new reminder.
      updateData.reminderSentAt = null;
    }

    const justCompleted = dto.isCompleted === true && !todo.isCompleted;
    const open = { parentId: id, isCompleted: false, deletedAt: null };
    const tickSubtasks = justCompleted && dto.completeSubtasks === true;
    if (justCompleted && !tickSubtasks) {
      // Done means all of it: the work left would disappear with the parent.
      if ((await this.prisma.client.todo.count({ where: open })) > 0) {
        throw new ConflictException('This todo still has open subtasks');
      }
    }
    if (dto.isCompleted !== undefined) {
      updateData.isCompleted = dto.isCompleted;
      if (justCompleted) {
        updateData.completedAt = new Date();
        updateData.completedById = userId;
      } else if (!dto.isCompleted) {
        updateData.completedAt = null;
        updateData.completedById = null;
      }
    }

    const saved =
      groupId === undefined && !shares && !tickSubtasks
        ? await this.prisma.client.todo.update({
            where: { id },
            data: updateData,
            include: TODO_INCLUDE,
          })
        : await this.prisma.client.$transaction(async (tx) => {
            const updated = await tx.todo.update({
              where: { id },
              data: updateData,
              include: TODO_INCLUDE,
            });
            // Subtasks stay with their parent.
            await tx.todo.updateMany({
              where: { parentId: id },
              data: {
                groupId,
                ...(shares ? { scope } : {}),
                ...(moves ? { siteId } : {}),
              },
            });
            if (tickSubtasks) {
              await tx.todo.updateMany({
                where: open,
                data: {
                  isCompleted: true,
                  completedAt: new Date(),
                  completedById: userId,
                },
              });
            }
            return updated;
          });

    if (todo.isCompleted && dto.isCompleted === false) {
      await this.reopenParent(todo.parentId);
    }

    this.inBackground(`Could not announce the change of todo ${saved.id}`, () =>
      // Shared just now: for the others it is a new collective todo.
      shares
        ? this.announceCreated(saved, userId)
        : this.notifyAfterUpdate(todo, saved, userId, justCompleted),
    );
    return saved;
  }

  /** A subtask to do again means its parent is not done either. */
  private async reopenParent(parentId: number | null) {
    if (parentId === null) return;
    await this.prisma.client.todo.updateMany({
      where: { id: parentId, isCompleted: true },
      data: { isCompleted: false, completedAt: null, completedById: null },
    });
  }

  /** Where an update leaves the todo: its scope and its site, when both are allowed. */
  private destination(
    todo: Pick<Todo, 'scope' | 'siteId' | 'parentId'>,
    dto: UpdateTodoDto,
    actor: TodoActor,
  ): { scope: TodoScope; siteId: number } {
    const scope = dto.scope ?? todo.scope;
    const siteId = dto.siteId ?? todo.siteId;
    if (scope === todo.scope && siteId === todo.siteId) {
      return { scope, siteId };
    }
    if (todo.parentId !== null) {
      throw new BadRequestException('A subtask follows its parent');
    }
    if (scope !== todo.scope) {
      if (scope === TodoScope.PRIVATE) {
        throw new BadRequestException(
          'A collective todo cannot become private',
        );
      }
      if (!isManager(actor.role)) {
        throw new ForbiddenException(
          'You need MANAGER or above role to share a todo',
        );
      }
    }
    if (siteId !== todo.siteId) this.creationSite(siteId, actor);
    return { scope, siteId };
  }

  /** Tells the people concerned that a collective todo moved; failures stay silent. */
  private async notifyAfterUpdate(
    before: Todo,
    after: Todo & { assigneeId: number | null },
    actorId: number,
    justCompleted: boolean,
  ) {
    if (!this.inbox || before.scope !== TodoScope.COLLECTIVE) return;
    try {
      if (
        after.assigneeId !== null &&
        after.assigneeId !== before.assigneeId &&
        after.assigneeId !== actorId
      ) {
        const channels = await this.todoChannels();
        await this.broadcast('Tâche assignée', after, actorId, channels);
        await this.notifyAssigned(after.assigneeId, after, actorId, channels);
      }
      if (
        after.groupId !== null &&
        after.groupId !== before.groupId &&
        after.assigneeId === null
      ) {
        // Handed over to a team: all its members hear about it, not one person.
        const channels = await this.todoChannels();
        await this.broadcast(
          'Tâche confiée à une équipe',
          after,
          actorId,
          channels,
        );
        await this.notifyTeam(after, actorId, channels, {
          type: 'todo.assigned_team',
          title: 'Tâche confiée à votre équipe',
          verb: 'a confié à votre équipe',
        });
      }
      if (justCompleted) {
        const concerned = new Set(
          [after.assigneeId, after.userId].filter(
            (id): id is number => id !== null && id !== actorId,
          ),
        );
        if (concerned.size > 0) {
          const who = await this.displayName(actorId);
          for (const userId of concerned) {
            await this.tell(userId, {
              type: 'todo.completed',
              title: 'Tâche terminée',
              body: `${who} a terminé : ${after.title}`,
              todoId: after.id,
            });
          }
        }
      }
    } catch (error) {
      this.logger.error(
        `Could not notify about todo ${after.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Moves the ticked top-level todos of a tab to the trash with their subtasks. A ticked
   * todo that still has an unticked subtask stays: its remaining work would vanish with it.
   */
  async clearCompleted(scope: TodoScope, actor: TodoActor, only?: number[]) {
    if (scope === TodoScope.COLLECTIVE && !isManager(actor.role)) {
      throw new ForbiddenException(
        'You need MANAGER or above role to delete collective todos',
      );
    }
    const doomed = await this.prisma.client.todo.findMany({
      where: {
        AND: [
          {
            deletedAt: null,
            isCompleted: true,
            // Same window as the list: the older ones are only in the history.
            completedAt: { gte: new Date(Date.now() - DAY_MS) },
            parentId: null,
            ...(only ? { id: { in: only } } : {}),
            subtasks: { none: { isCompleted: false, deletedAt: null } },
          },
          this.visibleTo(actor, scope),
        ],
      },
      select: { id: true },
    });
    const ids = doomed.map((t) => t.id);
    if (ids.length > 0) await this.moveToTrash(ids);
    return { count: ids.length };
  }

  /** To the trash, with its subtasks; `purgeTrash` deletes it for good after a month. */
  async remove(id: number, actor: TodoActor) {
    const todo = await this.findVisible(id, actor);
    this.assertCanManage(todo, actor);
    await this.moveToTrash([id]);
    return { success: true };
  }

  private async moveToTrash(ids: number[]) {
    await this.prisma.client.todo.updateMany({
      where: {
        deletedAt: null,
        OR: [{ id: { in: ids } }, { parentId: { in: ids } }],
      },
      data: { deletedAt: new Date() },
    });
  }

  // ------------------------------------------------------------------
  // Trash
  // ------------------------------------------------------------------

  /** What this person may restore; subtasks deleted with their parent are not repeated. */
  async listTrash(actor: TodoActor) {
    const items = await this.prisma.client.todo.findMany({
      where: {
        AND: [
          { deletedAt: { not: null } },
          { OR: [{ parentId: null }, { parent: { deletedAt: null } }] },
          isManager(actor.role)
            ? this.visibleTo(actor)
            : {
                // What they can restore: their private todos, and the team todos they made.
                OR: [
                  this.privateCondition(actor.userId),
                  {
                    scope: TodoScope.COLLECTIVE,
                    userId: actor.userId,
                    groupId: { in: actor.groupIds },
                    ...(actor.siteIds === null
                      ? {}
                      : { siteId: { in: actor.siteIds } }),
                  },
                ],
              },
        ],
      },
      orderBy: [{ deletedAt: 'desc' }, { id: 'desc' }],
      take: TRASH_PAGE,
      include: { ...TODO_INCLUDE, parent: { select: { title: true } } },
    });
    return { retentionDays: TRASH_RETENTION_DAYS, items };
  }

  private async findInTrash(id: number, actor: TodoActor) {
    const todo = await this.prisma.client.todo.findUnique({ where: { id } });
    if (!todo?.deletedAt || !this.canSee(todo, actor)) {
      throw new NotFoundException(`Todo with ID ${id} not found`);
    }
    this.assertCanManage(todo, actor);
    return { ...todo, deletedAt: todo.deletedAt };
  }

  /** Back where it was, with the subtasks that were deleted along with it. */
  async restore(id: number, actor: TodoActor) {
    const todo = await this.findInTrash(id, actor);
    if (todo.parentId !== null) {
      const parent = await this.prisma.client.todo.findUnique({
        where: { id: todo.parentId },
        select: { deletedAt: true },
      });
      if (parent?.deletedAt) {
        throw new BadRequestException('Restore the parent todo first');
      }
    }
    await this.prisma.client.todo.updateMany({
      where: { OR: [{ id }, { parentId: id, deletedAt: todo.deletedAt }] },
      data: { deletedAt: null },
    });
    return { success: true };
  }

  /** Deletes one todo of the trash for good. */
  async purge(id: number, actor: TodoActor) {
    await this.findInTrash(id, actor);
    await this.deleteForGood([id]);
    return { success: true };
  }

  /** Daily upkeep: whatever stayed in the trash longer than the retention goes for good. */
  async purgeTrash(now: Date = new Date()): Promise<number> {
    const limit = new Date(now.getTime() - TRASH_RETENTION_DAYS * DAY_MS);
    const old = await this.prisma.client.todo.findMany({
      where: { deletedAt: { lt: limit } },
      select: { id: true },
    });
    if (old.length > 0) await this.deleteForGood(old.map((t) => t.id));
    return old.length;
  }

  /** The rows cascade to the subtasks; their files have to be listed before. */
  private async deleteForGood(ids: number[]) {
    const files = await this.prisma.client.todoAttachment.findMany({
      where: {
        todo: { OR: [{ id: { in: ids } }, { parentId: { in: ids } }] },
      },
      select: { id: true },
    });
    await this.prisma.client.todo.deleteMany({ where: { id: { in: ids } } });
    await this.deleteAttachmentFiles(files.map((f) => f.id));
  }

  /**
   * Sets the manual order of one priority group. Private todos: their owner;
   * collective ones: managers.
   */
  async reorder(ids: number[], actor: TodoActor) {
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Duplicate ids');
    }
    const todos = await this.prisma.client.todo.findMany({
      where: {
        AND: [
          { id: { in: ids }, deletedAt: null, parentId: null },
          this.visibleTo(actor),
        ],
      },
      select: {
        id: true,
        scope: true,
        userId: true,
        groupId: true,
        priority: true,
      },
    });
    if (todos.length !== ids.length) {
      throw new NotFoundException('Some todos were not found');
    }
    for (const todo of todos) this.assertCanManage(todo, actor);
    if (new Set(todos.map((t) => t.priority)).size > 1) {
      throw new BadRequestException(
        'Only todos of the same priority can be ordered together',
      );
    }
    await this.prisma.client.$transaction(
      ids.map((id, index) =>
        this.prisma.client.todo.update({
          where: { id },
          data: { position: index + 1 },
        }),
      ),
    );
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Comments
  // ------------------------------------------------------------------

  /** The todo itself, for a link that targets it even when the lists do not show it. */
  async findOne(todoId: number, actor: TodoActor) {
    await this.findVisible(todoId, actor);
    const todo = await this.prisma.client.todo.findUniqueOrThrow({
      where: { id: todoId },
      include: TODO_INCLUDE,
    });
    const [withUnread] = await this.withUnread([todo], actor.userId);
    return withUnread;
  }

  /**
   * Adds `unreadComments` (comments of other people the user has not been shown yet) to
   * each todo with one grouped query for the whole page, never one per row.
   */
  private async withUnread<T extends { id: number }>(
    todos: T[],
    userId: number,
  ): Promise<Array<T & { unreadComments: number }>> {
    if (todos.length === 0) return [];
    const rows = await this.prisma.client.$queryRaw<
      Array<{ todo_id: number; unread: number }>
    >(Prisma.sql`
      SELECT c.todo_id, COUNT(*)::int AS unread
      FROM todo_comments c
      LEFT JOIN todo_comment_reads r
        ON r.todo_id = c.todo_id AND r.user_id = ${userId}
      WHERE c.todo_id IN (${Prisma.join(todos.map((t) => t.id))})
        AND c.user_id <> ${userId}
        AND c.legacy_read = false
        AND c.deleted_at IS NULL
        AND c.id > COALESCE(r.last_read_comment_id, 0)
      GROUP BY c.todo_id
    `);
    const unread = new Map(rows.map((row) => [row.todo_id, row.unread]));
    return todos.map((todo) => ({
      ...todo,
      unreadComments: unread.get(todo.id) ?? 0,
    }));
  }

  /**
   * Active people who may see this todo, among `candidateIds` (all of them when omitted).
   * Assignment or a mention never grants access: this is the same rule as the lists.
   */
  private async peopleWhoCanSee(
    todo: Pick<Todo, 'scope' | 'userId' | 'groupId' | 'siteId'>,
    candidateIds?: number[],
  ) {
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      role: { not: 'GUEST' },
      sites: { some: { siteId: todo.siteId } },
      ...(candidateIds ? { id: { in: candidateIds } } : {}),
    };
    if (todo.scope === TodoScope.PRIVATE) {
      where.id = candidateIds
        ? { in: candidateIds.filter((id) => id === todo.userId) }
        : todo.userId;
    } else if (todo.groupId !== null) {
      where.OR = [
        { groupMemberships: { some: { groupId: todo.groupId } } },
        { id: todo.userId },
      ];
    }
    return this.prisma.client.user.findMany({
      where,
      select: {
        id: true,
        username: true,
        fullname: true,
        avatarUrl: true,
        email: true,
        todoReminderEmail: true,
      },
      orderBy: [{ fullname: 'asc' }, { username: 'asc' }],
    });
  }

  /** Teams whose members can see this todo: all the site's teams, or only the todo's own. */
  private async teamsWhoCanSee(
    todo: Pick<Todo, 'scope' | 'groupId' | 'siteId'>,
    candidateIds?: number[],
  ) {
    if (todo.scope === TodoScope.PRIVATE) return [];
    return this.prisma.client.group.findMany({
      where: {
        siteId: todo.siteId,
        deletedAt: null,
        ...(todo.groupId !== null ? { id: todo.groupId } : {}),
        ...(candidateIds ? { id: { in: candidateIds } } : {}),
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** The people and teams the @ list offers: only those who already have access. */
  async mentionTargets(todoId: number, actor: TodoActor) {
    const todo = await this.findVisible(todoId, actor);
    const [users, groups] = await Promise.all([
      this.peopleWhoCanSee(todo),
      this.teamsWhoCanSee(todo),
    ]);
    return {
      users: users
        .filter((user) => user.id !== actor.userId)
        .map(({ id, username, fullname, avatarUrl }) => ({
          id,
          username,
          fullname,
          avatarUrl,
        })),
      groups,
    };
  }

  async listComments(todoId: number, actor: TodoActor) {
    await this.findVisible(todoId, actor);
    const rows = await this.prisma.client.todoComment.findMany({
      where: { todoId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: COMMENT_INCLUDE,
    });
    return rows.map((row) => this.presentComment(row));
  }

  /** A deleted root that still has replies keeps its slot but never its old text. */
  private presentComment<
    C extends { body: string; deletedAt: Date | null; mentions?: unknown[] },
  >(comment: C) {
    if (!comment.deletedAt) return { ...comment, deleted: false };
    return { ...comment, body: '', mentions: [], deleted: true };
  }

  /** `user:3` / `group:7` -> checked against who can really see the todo. */
  private async resolveMentions(
    todo: Todo,
    refs: string[] | undefined,
    authorId: number,
  ) {
    const userIds = new Set<number>();
    const groupIds = new Set<number>();
    for (const ref of refs ?? []) {
      const [kind, raw] = ref.split(':');
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) {
        throw new BadRequestException('Invalid mention');
      }
      if (kind === 'user') userIds.add(id);
      else if (kind === 'group') groupIds.add(id);
      else throw new BadRequestException('Invalid mention');
    }
    userIds.delete(authorId);
    const [users, groups] = await Promise.all([
      userIds.size > 0
        ? this.peopleWhoCanSee(todo, [...userIds])
        : Promise.resolve([]),
      groupIds.size > 0
        ? this.teamsWhoCanSee(todo, [...groupIds])
        : Promise.resolve([]),
    ]);
    // Same answer whatever is wrong, so a mention cannot probe who exists elsewhere.
    if (users.length !== userIds.size || groups.length !== groupIds.size) {
      throw new BadRequestException(
        'A mentioned person or team is not allowed',
      );
    }
    return { userIds: [...userIds], groupIds: [...groupIds] };
  }

  async addComment(
    todoId: number,
    dto: CreateTodoCommentDto,
    actor: TodoActor,
  ) {
    const todo = await this.findVisible(todoId, actor);
    const text = dto.body.trim();
    if (!text) throw new BadRequestException('A comment cannot be empty');

    let parentId: number | null = null;
    if (dto.parentId !== undefined) {
      const parent = await this.prisma.client.todoComment.findFirst({
        where: { id: dto.parentId, todoId },
        select: { id: true, parentId: true },
      });
      if (!parent) throw new NotFoundException('Comment not found');
      // A thread has one level: an answer to a reply joins the same thread.
      parentId = parent.parentId ?? parent.id;
    }
    const mentioned = await this.resolveMentions(
      todo,
      dto.mentions,
      actor.userId,
    );

    const comment = await this.prisma.client.todoComment.create({
      data: {
        todoId,
        userId: actor.userId,
        body: text,
        parentId,
        mentions: {
          create: [
            ...mentioned.userIds.map((userId) => ({ userId })),
            ...mentioned.groupIds.map((groupId) => ({ groupId })),
          ],
        },
      },
      include: COMMENT_INCLUDE,
    });

    // The comment is saved: whatever happens to the notifications must not undo it.
    this.inBackground(
      `Could not notify about comment ${comment.id} on todo ${todoId}`,
      () => this.notifyComment(todo, comment, mentioned),
    );
    return this.presentComment(comment);
  }

  /** Its author may correct a comment; only people newly mentioned are told. */
  async updateComment(
    todoId: number,
    commentId: number,
    dto: UpdateTodoCommentDto,
    actor: TodoActor,
  ) {
    const todo = await this.findVisible(todoId, actor);
    const before = await this.prisma.client.todoComment.findFirst({
      where: { id: commentId, todoId, deletedAt: null },
      include: { mentions: true },
    });
    if (!before) throw new NotFoundException('Comment not found');
    if (before.userId !== actor.userId) {
      throw new ForbiddenException('You can only edit your own comments');
    }
    const text = dto.body.trim();
    if (!text) throw new BadRequestException('A comment cannot be empty');

    // Mentions that were already there stay as they are, even if the person has since
    // lost access: only the new ones are checked.
    const wanted = new Set(dto.mentions ?? []);
    const refOf = (m: { userId: number | null; groupId: number | null }) =>
      m.userId !== null ? `user:${m.userId}` : `group:${m.groupId}`;
    const known = new Set(before.mentions.map(refOf));
    const added = await this.resolveMentions(
      todo,
      [...wanted].filter((ref) => !known.has(ref)),
      actor.userId,
    );
    const comment = await this.prisma.client.todoComment.update({
      where: { id: commentId },
      data: {
        body: text,
        ...(text !== before.body ? { editedAt: new Date() } : {}),
        mentions: {
          deleteMany: {
            id: {
              in: before.mentions
                .filter((m) => !wanted.has(refOf(m)))
                .map((m) => m.id),
            },
          },
          create: [
            ...added.userIds.map((userId) => ({ userId })),
            ...added.groupIds.map((groupId) => ({ groupId })),
          ],
        },
      },
      include: COMMENT_INCLUDE,
    });

    if (added.userIds.length + added.groupIds.length > 0) {
      this.inBackground(
        `Could not notify about comment ${commentId} on todo ${todoId}`,
        () => this.notifyComment(todo, comment, added, { onlyMentioned: true }),
      );
    }
    return this.presentComment(comment);
  }

  /**
   * Tells the assignee and the people or teams mentioned, once each. A team is told only
   * when it is mentioned; the author, the creator and the whole assignment team are not told
   * just for being so.
   */
  private async notifyComment(
    todo: Todo,
    comment: {
      id: number;
      body: string;
      userId: number;
      user: { fullname: string | null; username: string };
    },
    mentioned: { userIds: number[]; groupIds: number[] },
    options: { onlyMentioned?: boolean } = {},
  ) {
    const mentionedIds = new Set(mentioned.userIds);
    if (mentioned.groupIds.length > 0) {
      const members = await this.prisma.client.userGroupMembership.findMany({
        where: { groupId: { in: mentioned.groupIds } },
        select: { userId: true },
      });
      for (const member of members) mentionedIds.add(member.userId);
    }
    const wanted = new Set(mentionedIds);
    if (todo.assigneeId !== null && !options.onlyMentioned)
      wanted.add(todo.assigneeId);
    wanted.delete(comment.userId);
    if (wanted.size === 0) return;

    // Deleted accounts and people without access are dropped here.
    const people = await this.peopleWhoCanSee(todo, [...wanted]);
    if (people.length === 0) return;

    const channels = await this.todoChannels();
    const who = comment.user.fullname || comment.user.username;
    const excerpt = comment.body.slice(0, 120);
    for (const person of people) {
      const isMention = mentionedIds.has(person.id);
      try {
        await this.tell(
          person.id,
          {
            type: isMention ? 'todo.mention' : 'todo.comment',
            title: isMention
              ? 'Vous avez été mentionné'
              : 'Nouveau commentaire',
            body: `${who} sur « ${todo.title} » : ${excerpt}`,
            todoId: todo.id,
            commentId: comment.id,
          },
          channels,
        );
        if (channels.email && person.todoReminderEmail) {
          await this.mail(
            isMention ? 'MENTION' : 'COMMENT',
            person.id,
            todo,
            comment.userId,
            { excerpt, commentId: comment.id },
          );
        }
      } catch (error) {
        this.logger.warn(
          `Comment notification to user ${person.id} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  /**
   * Marks as read what the person was actually shown: comments up to `upToCommentId` that
   * belong to this todo. The mark only moves forward, so two devices cannot undo each other.
   */
  async markCommentsRead(
    todoId: number,
    upToCommentId: number,
    actor: TodoActor,
  ) {
    await this.findVisible(todoId, actor);
    const shown = await this.prisma.client.todoComment.findFirst({
      where: { todoId, id: { lte: upToCommentId } },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    if (!shown) return { lastReadCommentId: 0 };
    await this.prisma.client.$executeRaw`
      INSERT INTO todo_comment_reads (todo_id, user_id, last_read_comment_id, updated_at)
      VALUES (${todoId}, ${actor.userId}, ${shown.id}, now())
      ON CONFLICT (todo_id, user_id) DO UPDATE
        SET last_read_comment_id = GREATEST(todo_comment_reads.last_read_comment_id, EXCLUDED.last_read_comment_id),
            updated_at = now()`;
    return { lastReadCommentId: shown.id };
  }

  async deleteComment(todoId: number, commentId: number, actor: TodoActor) {
    await this.findVisible(todoId, actor);
    const comment = await this.prisma.client.todoComment.findFirst({
      where: { id: commentId, todoId, deletedAt: null },
    });
    if (!comment) throw new NotFoundException('Comment not found');
    if (comment.userId !== actor.userId && !isManager(actor.role)) {
      throw new ForbiddenException('You can only delete your own comments');
    }
    const replies = await this.prisma.client.todoComment.count({
      where: { parentId: commentId },
    });
    if (replies > 0) {
      // Keep the slot so the answers still make sense, but drop the text and its mentions.
      await this.prisma.client.$transaction([
        this.prisma.client.todoCommentMention.deleteMany({
          where: { commentId },
        }),
        this.prisma.client.todoComment.update({
          where: { id: commentId },
          data: { body: '', deletedAt: new Date() },
        }),
      ]);
      return { success: true };
    }
    await this.prisma.client.todoComment.delete({ where: { id: commentId } });
    // The last answer of an already deleted root: the empty slot has no reason to stay.
    if (comment.parentId !== null) {
      const parent = await this.prisma.client.todoComment.findUnique({
        where: { id: comment.parentId },
        select: { deletedAt: true, _count: { select: { replies: true } } },
      });
      if (parent?.deletedAt && parent._count.replies === 0) {
        await this.prisma.client.todoComment.delete({
          where: { id: comment.parentId },
        });
      }
    }
    return { success: true };
  }

  // ------------------------------------------------------------------
  // Attachments
  // ------------------------------------------------------------------

  async listAttachments(todoId: number, actor: TodoActor) {
    await this.findVisible(todoId, actor);
    return this.prisma.client.todoAttachment.findMany({
      where: { todoId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        filename: true,
        mimeType: true,
        size: true,
        createdAt: true,
        uploader: USER_BRIEF,
      },
    });
  }

  async addAttachment(
    todoId: number,
    file: { buffer: Buffer; originalname?: string },
    actor: TodoActor,
  ) {
    await this.findVisible(todoId, actor);
    const mimeType = detectAttachmentType(file.buffer);
    if (!mimeType || file.buffer.length > ATTACHMENT_MAX_BYTES) {
      throw new BadRequestException('Use a PNG, JPEG, WebP or PDF up to 5 MB');
    }
    const existing = await this.prisma.client.todoAttachment.count({
      where: { todoId },
    });
    if (existing >= ATTACHMENTS_PER_TODO) {
      throw new BadRequestException(
        `A todo holds at most ${ATTACHMENTS_PER_TODO} attachments`,
      );
    }
    const filename =
      basename(file.originalname ?? '')
        .replace(/[\r\n"\\/]/g, '_')
        .slice(0, 255) || 'file';
    const id = randomUUID();
    const path = join(getTodoAttachmentsDir(), id);
    await fs.writeFile(path, file.buffer, { flag: 'wx', mode: 0o600 });
    try {
      return await this.prisma.client.todoAttachment.create({
        data: {
          id,
          todoId,
          uploaderId: actor.userId,
          filename,
          mimeType,
          size: file.buffer.length,
        },
        select: { id: true, filename: true, mimeType: true, size: true },
      });
    } catch (error) {
      await fs.unlink(path).catch(() => undefined);
      throw error;
    }
  }

  async downloadAttachment(
    todoId: number,
    attachmentId: string,
    actor: TodoActor,
  ) {
    await this.findVisible(todoId, actor);
    const attachment = await this.prisma.client.todoAttachment.findFirst({
      where: { id: attachmentId, todoId },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');
    const path = join(getTodoAttachmentsDir(), attachment.id);
    try {
      await fs.access(path);
    } catch {
      throw new NotFoundException('Attachment file not found');
    }
    return {
      stream: createReadStream(path),
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      size: attachment.size,
    };
  }

  async deleteAttachment(
    todoId: number,
    attachmentId: string,
    actor: TodoActor,
  ) {
    const todo = await this.findVisible(todoId, actor);
    const attachment = await this.prisma.client.todoAttachment.findFirst({
      where: { id: attachmentId, todoId },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');
    const mayDelete =
      attachment.uploaderId === actor.userId ||
      isManager(actor.role) ||
      (todo.scope === TodoScope.PRIVATE && todo.userId === actor.userId) ||
      this.ownsTeamTodo(todo, actor);
    if (!mayDelete) {
      throw new ForbiddenException('You can only delete your own attachments');
    }
    await this.prisma.client.todoAttachment.delete({
      where: { id: attachmentId },
    });
    await this.deleteAttachmentFiles([attachmentId]);
    return { success: true };
  }

  /** Best effort: a file that cannot be removed must not undo a deletion that happened. */
  private async deleteAttachmentFiles(ids: string[]) {
    await Promise.all(
      ids.map((id) =>
        fs.unlink(join(getTodoAttachmentsDir(), id)).catch(() => undefined),
      ),
    );
  }

  // ------------------------------------------------------------------
  // Reminder preferences
  // ------------------------------------------------------------------

  async getPreferences(userId: number) {
    const user = await this.prisma.client.user.findUnique({
      where: { id: userId },
      select: {
        todoReminderEmail: true,
        todoReminderPush: true,
        todoReminderCollective: true,
      },
    });
    return {
      email: user?.todoReminderEmail ?? true,
      push: user?.todoReminderPush ?? true,
      collective: user?.todoReminderCollective ?? true,
    };
  }

  async updatePreferences(
    userId: number,
    dto: { email?: boolean; push?: boolean; collective?: boolean },
  ) {
    await this.prisma.client.user.update({
      where: { id: userId },
      data: {
        todoReminderEmail: dto.email,
        todoReminderPush: dto.push,
        todoReminderCollective: dto.collective,
      },
    });
    return this.getPreferences(userId);
  }
}
