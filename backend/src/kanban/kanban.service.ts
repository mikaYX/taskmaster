import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { KanbanScope, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { TodoActor } from '../todos/todo-actor.service';
import {
  CreateBoardDto,
  CreateCardDto,
  CreateColumnDto,
  MAX_COLUMNS,
  MoveCardDto,
  UpdateBoardDto,
  UpdateCardDto,
  UpdateColumnDto,
} from './dto/kanban.dto';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A card sits this long in a done column before it is archived. */
export const ARCHIVE_AFTER_DAYS = 7;
/** What is deleted stays this long in the trash. */
export const TRASH_DAYS = 30;

const DEFAULT_COLUMNS = ['To do', 'In progress', 'Done'];

const USER_BRIEF = {
  select: { id: true, username: true, fullname: true, avatarUrl: true },
};
const CARD_INCLUDE = { assignee: USER_BRIEF };

const isManager = (role: string) =>
  role === 'MANAGER' || role === 'ADMIN' || role === 'SUPER_ADMIN';

type BoardAccess = Pick<
  Prisma.KanbanBoardGetPayload<object>,
  'scope' | 'userId' | 'siteId' | 'groupId'
>;

const onSite = (board: BoardAccess, actor: TodoActor) =>
  actor.siteIds === null || actor.siteIds.includes(board.siteId);

/** Who sees a board: its owner (private), a team and the managers (team), the whole site (site). */
export function canView(board: BoardAccess, actor: TodoActor): boolean {
  if (board.scope === KanbanScope.PRIVATE) return board.userId === actor.userId;
  if (!onSite(board, actor)) return false;
  if (board.scope === KanbanScope.SITE) return true;
  return (
    isManager(actor.role) ||
    board.userId === actor.userId ||
    (board.groupId !== null && actor.groupIds.includes(board.groupId))
  );
}

/** Who shapes a board (name, columns, deletion): its creator, and the managers of a shared one. */
export function canManage(board: BoardAccess, actor: TodoActor): boolean {
  if (board.scope === KanbanScope.PRIVATE) return board.userId === actor.userId;
  return (
    onSite(board, actor) &&
    (isManager(actor.role) || board.userId === actor.userId)
  );
}

/**
 * Kanban boards. A board has free columns; a card sits in one column, in a manual order.
 * Cards dropped in a "done" column are archived after a week, whatever is deleted waits a
 * month in the trash.
 */
@Injectable()
export class KanbanService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------- boards

  private visibleWhere(actor: TodoActor): Prisma.KanbanBoardWhereInput {
    const site =
      actor.siteIds === null ? {} : { siteId: { in: actor.siteIds } };
    return {
      OR: [
        { scope: KanbanScope.PRIVATE, userId: actor.userId },
        {
          scope: KanbanScope.TEAM,
          ...site,
          ...(isManager(actor.role)
            ? {}
            : {
                OR: [
                  { userId: actor.userId },
                  { groupId: { in: actor.groupIds } },
                ],
              }),
        },
        { scope: KanbanScope.SITE, ...site },
      ],
    };
  }

  async listBoards(actor: TodoActor) {
    const boards = await this.prisma.client.kanbanBoard.findMany({
      where: { deletedAt: null, ...this.visibleWhere(actor) },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: {
        site: { select: { id: true, name: true } },
        group: { select: { id: true, name: true } },
        _count: {
          select: { cards: { where: { deletedAt: null, archivedAt: null } } },
        },
      },
    });
    return boards.map((board) => ({
      ...board,
      canManage: canManage(board, actor),
    }));
  }

  private async loadBoard(id: number, actor: TodoActor, trashed = false) {
    const board = await this.prisma.client.kanbanBoard.findFirst({
      where: { id, deletedAt: trashed ? { not: null } : null },
    });
    // The same answer whether it is missing or forbidden: nothing leaks.
    if (!board || !canView(board, actor)) {
      throw new NotFoundException('Board not found');
    }
    return board;
  }

  private async manageableBoard(id: number, actor: TodoActor, trashed = false) {
    const board = await this.loadBoard(id, actor, trashed);
    if (!canManage(board, actor)) {
      throw new ForbiddenException(
        'Only its creator or a manager can change this board',
      );
    }
    return board;
  }

  async getBoard(id: number, actor: TodoActor) {
    await this.loadBoard(id, actor);
    const board = await this.prisma.client.kanbanBoard.findUniqueOrThrow({
      where: { id },
      include: {
        site: { select: { id: true, name: true } },
        group: { select: { id: true, name: true } },
        columns: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          include: {
            cards: {
              where: { deletedAt: null, archivedAt: null },
              orderBy: [{ position: 'asc' }, { id: 'asc' }],
              include: CARD_INCLUDE,
            },
          },
        },
      },
    });
    return { ...board, canManage: canManage(board, actor) };
  }

  private requireSite(dto: { siteId?: number }, actor: TodoActor): number {
    const siteId = dto.siteId ?? actor.siteId;
    if (siteId === undefined) {
      throw new BadRequestException('Choose a site for this board');
    }
    if (actor.siteIds !== null && !actor.siteIds.includes(siteId)) {
      throw new ForbiddenException('You are not on this site');
    }
    return siteId;
  }

  async createBoard(dto: CreateBoardDto, actor: TodoActor) {
    const scope = dto.scope ?? KanbanScope.PRIVATE;
    let siteId: number;
    let groupId: number | null = null;

    if (scope === KanbanScope.TEAM) {
      if (dto.groupId === undefined) {
        throw new BadRequestException('Choose the team of this board');
      }
      if (!isManager(actor.role) && !actor.groupIds.includes(dto.groupId)) {
        throw new ForbiddenException(
          'You can create boards for your own teams only',
        );
      }
      const group = await this.prisma.client.group.findFirst({
        where: { id: dto.groupId, deletedAt: null },
        select: { id: true, siteId: true },
      });
      if (!group) throw new BadRequestException('This team does not exist');
      if (actor.siteIds !== null && !actor.siteIds.includes(group.siteId)) {
        throw new ForbiddenException('You are not on the site of this team');
      }
      groupId = group.id;
      siteId = group.siteId;
    } else {
      if (scope === KanbanScope.SITE && !isManager(actor.role)) {
        throw new ForbiddenException(
          'Only managers create a board for a whole site',
        );
      }
      siteId = this.requireSite(dto, actor);
    }

    const names = dto.columns?.length ? dto.columns : DEFAULT_COLUMNS;
    const board = await this.prisma.client.kanbanBoard.create({
      data: {
        name: dto.name,
        scope,
        userId: actor.userId,
        siteId,
        groupId,
        columns: {
          create: names.map((name, position) => ({
            name,
            position,
            // With a single column nothing is "finished".
            isDone: names.length > 1 && position === names.length - 1,
          })),
        },
      },
    });
    return this.getBoard(board.id, actor);
  }

  async updateBoard(id: number, dto: UpdateBoardDto, actor: TodoActor) {
    await this.manageableBoard(id, actor);
    await this.prisma.client.kanbanBoard.update({
      where: { id },
      data: { name: dto.name },
    });
    return this.getBoard(id, actor);
  }

  async deleteBoard(id: number, actor: TodoActor) {
    await this.manageableBoard(id, actor);
    await this.prisma.client.kanbanBoard.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    return { id };
  }

  async restoreBoard(id: number, actor: TodoActor) {
    await this.manageableBoard(id, actor, true);
    await this.prisma.client.kanbanBoard.update({
      where: { id },
      data: { deletedAt: null },
    });
    return this.getBoard(id, actor);
  }

  /** The teams the person can make a board for (their own; every team of their sites for a manager). */
  async teamTargets(actor: TodoActor) {
    return this.prisma.client.group.findMany({
      where: {
        deletedAt: null,
        ...(isManager(actor.role) ? {} : { id: { in: actor.groupIds } }),
        ...(actor.siteIds === null ? {} : { siteId: { in: actor.siteIds } }),
      },
      select: { id: true, name: true, siteId: true },
      orderBy: { name: 'asc' },
    });
  }

  // --------------------------------------------------------------- columns

  async addColumn(boardId: number, dto: CreateColumnDto, actor: TodoActor) {
    await this.manageableBoard(boardId, actor);
    const columns = await this.prisma.client.kanbanColumn.findMany({
      where: { boardId },
      select: { position: true },
    });
    if (columns.length >= MAX_COLUMNS) {
      throw new BadRequestException(
        `A board has ${MAX_COLUMNS} columns at most`,
      );
    }
    return this.prisma.client.kanbanColumn.create({
      data: {
        boardId,
        name: dto.name,
        isDone: dto.isDone ?? false,
        position: Math.max(-1, ...columns.map((c) => c.position)) + 1,
      },
    });
  }

  private async manageableColumn(id: number, actor: TodoActor) {
    const column = await this.prisma.client.kanbanColumn.findUnique({
      where: { id },
    });
    if (!column) throw new NotFoundException('Column not found');
    await this.manageableBoard(column.boardId, actor);
    return column;
  }

  async updateColumn(id: number, dto: UpdateColumnDto, actor: TodoActor) {
    const column = await this.manageableColumn(id, actor);
    const updated = await this.prisma.client.$transaction(async (tx) => {
      const next = await tx.kanbanColumn.update({
        where: { id },
        data: { name: dto.name, isDone: dto.isDone },
      });
      if (dto.isDone !== undefined && dto.isDone !== column.isDone) {
        // The cards already there follow the column: finished now, or no longer.
        if (dto.isDone) {
          await tx.kanbanCard.updateMany({
            where: { columnId: id, completedAt: null },
            data: { completedAt: new Date() },
          });
        } else {
          await tx.kanbanCard.updateMany({
            where: { columnId: id },
            data: { completedAt: null, archivedAt: null },
          });
        }
      }
      return next;
    });
    return updated;
  }

  async deleteColumn(id: number, moveTo: number | undefined, actor: TodoActor) {
    const column = await this.manageableColumn(id, actor);
    const others = await this.prisma.client.kanbanColumn.findMany({
      where: { boardId: column.boardId, id: { not: id } },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
    if (others.length === 0) {
      throw new BadRequestException('A board keeps at least one column');
    }
    const kept = await this.prisma.client.kanbanCard.count({
      where: { columnId: id, deletedAt: null },
    });
    if (kept > 0 && moveTo === undefined) {
      throw new ConflictException('Choose a column for the cards of this one');
    }
    const target =
      moveTo === undefined ? undefined : others.find((c) => c.id === moveTo);
    if (moveTo !== undefined && !target) {
      throw new BadRequestException('Choose another column of the same board');
    }

    await this.prisma.client.$transaction(async (tx) => {
      if (target) {
        const end = await tx.kanbanCard.aggregate({
          where: { columnId: target.id },
          _max: { position: true },
        });
        const cards = await tx.kanbanCard.findMany({
          where: { columnId: id, deletedAt: null },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
        });
        let position = (end._max.position ?? -1) + 1;
        const now = new Date();
        for (const card of cards) {
          await tx.kanbanCard.update({
            where: { id: card.id },
            data: {
              columnId: target.id,
              position: position++,
              ...this.landing(target.isDone, card.completedAt, now),
            },
          });
        }
      }
      // Cards of the trash go with the column.
      await tx.kanbanColumn.delete({ where: { id } });
      for (const [position, other] of others.entries()) {
        if (other.position !== position) {
          await tx.kanbanColumn.update({
            where: { id: other.id },
            data: { position },
          });
        }
      }
    });
    return { id };
  }

  async reorderColumns(boardId: number, ids: number[], actor: TodoActor) {
    await this.manageableBoard(boardId, actor);
    const columns = await this.prisma.client.kanbanColumn.findMany({
      where: { boardId },
      select: { id: true },
    });
    const same =
      ids.length === columns.length &&
      new Set(ids).size === ids.length &&
      columns.every((c) => ids.includes(c.id));
    if (!same)
      throw new BadRequestException('Give every column of the board, once');
    await this.prisma.client.$transaction(
      ids.map((id, position) =>
        this.prisma.client.kanbanColumn.update({
          where: { id },
          data: { position },
        }),
      ),
    );
    return { ids };
  }

  // ----------------------------------------------------------------- cards

  /** Finished when it lands in a done column, open again anywhere else. */
  private landing(isDone: boolean, completedAt: Date | null, now: Date) {
    return isDone
      ? { completedAt: completedAt ?? now }
      : { completedAt: null, archivedAt: null };
  }

  /** The person in charge belongs to the board: its owner, a team member or someone of the site. */
  private async assertAssignee(
    board: BoardAccess,
    assigneeId: number | null | undefined,
  ) {
    if (assigneeId === null || assigneeId === undefined) return;
    let ok: boolean;
    if (board.scope === KanbanScope.PRIVATE) {
      ok = assigneeId === board.userId;
    } else if (board.scope === KanbanScope.TEAM) {
      ok =
        board.groupId !== null &&
        (await this.prisma.client.userGroupMembership.count({
          where: {
            groupId: board.groupId,
            userId: assigneeId,
            user: { deletedAt: null },
          },
        })) > 0;
    } else {
      ok =
        (await this.prisma.client.userSiteAssignment.count({
          where: {
            siteId: board.siteId,
            userId: assigneeId,
            user: { deletedAt: null },
          },
        })) > 0;
    }
    if (!ok)
      throw new BadRequestException(
        'The person in charge is not on this board',
      );
  }

  /** The people a card of this board can be given to. */
  async members(boardId: number, actor: TodoActor) {
    const board = await this.loadBoard(boardId, actor);
    const user = { deletedAt: null, role: { not: 'GUEST' as const } };
    const select = {
      id: true,
      username: true,
      fullname: true,
      avatarUrl: true,
    };
    if (board.scope === KanbanScope.PRIVATE) {
      return this.prisma.client.user.findMany({
        where: { id: board.userId },
        select,
      });
    }
    const where: Prisma.UserWhereInput =
      board.scope === KanbanScope.TEAM
        ? {
            ...user,
            groupMemberships: { some: { groupId: board.groupId ?? -1 } },
          }
        : { ...user, sites: { some: { siteId: board.siteId } } };
    return this.prisma.client.user.findMany({
      where,
      select,
      orderBy: [{ fullname: 'asc' }, { username: 'asc' }],
    });
  }

  private async loadCard(id: number, actor: TodoActor, includeDeleted = false) {
    const card = await this.prisma.client.kanbanCard.findFirst({
      where: { id, ...(includeDeleted ? {} : { deletedAt: null }) },
      include: { board: true, column: true },
    });
    if (!card || card.board.deletedAt || !canView(card.board, actor)) {
      throw new NotFoundException('Card not found');
    }
    return card;
  }

  async createCard(dto: CreateCardDto, actor: TodoActor) {
    const column = await this.prisma.client.kanbanColumn.findUnique({
      where: { id: dto.columnId },
      include: { board: true },
    });
    if (!column || column.board.deletedAt || !canView(column.board, actor)) {
      throw new NotFoundException('Column not found');
    }
    await this.assertAssignee(column.board, dto.assigneeId);
    const end = await this.prisma.client.kanbanCard.aggregate({
      where: { columnId: column.id },
      _max: { position: true },
    });
    return this.prisma.client.kanbanCard.create({
      data: {
        boardId: column.boardId,
        columnId: column.id,
        title: dto.title,
        description: dto.description || null,
        priority: dto.priority,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        assigneeId: dto.assigneeId ?? null,
        createdById: actor.userId,
        position: (end._max.position ?? -1) + 1,
        completedAt: column.isDone ? new Date() : null,
      },
      include: CARD_INCLUDE,
    });
  }

  async updateCard(id: number, dto: UpdateCardDto, actor: TodoActor) {
    const card = await this.loadCard(id, actor);
    if (dto.assigneeId !== undefined && dto.assigneeId !== card.assigneeId) {
      await this.assertAssignee(card.board, dto.assigneeId);
    }
    return this.prisma.client.kanbanCard.update({
      where: { id },
      data: {
        title: dto.title,
        description:
          dto.description === undefined ? undefined : dto.description || null,
        priority: dto.priority,
        dueDate:
          dto.dueDate === undefined
            ? undefined
            : dto.dueDate === null
              ? null
              : new Date(dto.dueDate),
        assigneeId: dto.assigneeId,
      },
      include: CARD_INCLUDE,
    });
  }

  /**
   * Puts a card at a place of a column; both columns are numbered again, in one transaction.
   * Only the cards that change place are written.
   */
  async moveCard(id: number, dto: MoveCardDto, actor: TodoActor) {
    const card = await this.loadCard(id, actor);
    if (card.archivedAt)
      throw new BadRequestException('Restore the card before moving it');
    const target = await this.prisma.client.kanbanColumn.findUnique({
      where: { id: dto.columnId },
    });
    if (!target || target.boardId !== card.boardId) {
      throw new BadRequestException('Choose a column of the same board');
    }

    await this.prisma.client.$transaction(async (tx) => {
      // One move at a time on a board: what is read below stays true until the end.
      await tx.$queryRaw`SELECT id FROM kanban_boards WHERE id = ${card.boardId} FOR NO KEY UPDATE`;
      const moved = await tx.kanbanCard.findUniqueOrThrow({
        where: { id },
        select: { columnId: true, completedAt: true },
      });
      const live = { deletedAt: null, archivedAt: null };
      const inColumn = (columnId: number) =>
        tx.kanbanCard.findMany({
          where: { columnId, ...live, id: { not: id } },
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: { id: true, position: true },
        });
      const renumber = async (
        cards: ({ id: number; position: number } | null)[],
      ) => {
        for (const [position, other] of cards.entries()) {
          if (!other || other.position === position) continue;
          await tx.kanbanCard.update({
            where: { id: other.id },
            data: { position },
          });
        }
      };
      const others = await inColumn(target.id);
      const index = Math.min(dto.index, others.length);
      await tx.kanbanCard.update({
        where: { id },
        data: {
          columnId: target.id,
          position: index,
          ...this.landing(target.isDone, moved.completedAt, new Date()),
        },
      });
      await renumber([...others.slice(0, index), null, ...others.slice(index)]);
      if (moved.columnId !== target.id) {
        await renumber(await inColumn(moved.columnId));
      }
    });
    return this.prisma.client.kanbanCard.findUniqueOrThrow({
      where: { id },
      include: CARD_INCLUDE,
    });
  }

  async archiveCard(id: number, actor: TodoActor) {
    await this.loadCard(id, actor);
    return this.prisma.client.kanbanCard.update({
      where: { id },
      data: { archivedAt: new Date() },
      include: CARD_INCLUDE,
    });
  }

  /** Back in its column: a card that was archived while finished starts its week again. */
  async unarchiveCard(id: number, actor: TodoActor) {
    const card = await this.loadCard(id, actor);
    const end = await this.prisma.client.kanbanCard.aggregate({
      where: { columnId: card.columnId },
      _max: { position: true },
    });
    return this.prisma.client.kanbanCard.update({
      where: { id },
      data: {
        archivedAt: null,
        position: (end._max.position ?? -1) + 1,
        completedAt: card.column.isDone ? new Date() : null,
      },
      include: CARD_INCLUDE,
    });
  }

  async listArchive(boardId: number, actor: TodoActor) {
    await this.loadBoard(boardId, actor);
    return this.prisma.client.kanbanCard.findMany({
      where: { boardId, deletedAt: null, archivedAt: { not: null } },
      orderBy: [{ archivedAt: 'desc' }, { id: 'desc' }],
      include: {
        ...CARD_INCLUDE,
        column: { select: { id: true, name: true } },
      },
    });
  }

  async deleteCard(id: number, actor: TodoActor) {
    await this.loadCard(id, actor);
    await this.prisma.client.kanbanCard.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    return { id };
  }

  async restoreCard(id: number, actor: TodoActor) {
    const card = await this.loadCard(id, actor, true);
    if (!card.deletedAt) return card;
    if (card.createdById !== actor.userId && !canManage(card.board, actor)) {
      throw new ForbiddenException(
        'Only its creator or a manager can restore this card',
      );
    }
    const end = await this.prisma.client.kanbanCard.aggregate({
      where: { columnId: card.columnId },
      _max: { position: true },
    });
    return this.prisma.client.kanbanCard.update({
      where: { id },
      data: { deletedAt: null, position: (end._max.position ?? -1) + 1 },
      include: CARD_INCLUDE,
    });
  }

  // ----------------------------------------------------------------- trash

  /** Boards the person can restore, and cards they deleted (or that sit on a board they manage). */
  async listTrash(actor: TodoActor) {
    const boards = await this.prisma.client.kanbanBoard.findMany({
      where: { deletedAt: { not: null }, ...this.visibleWhere(actor) },
      orderBy: { deletedAt: 'desc' },
      include: { site: { select: { id: true, name: true } } },
    });
    const cards = await this.prisma.client.kanbanCard.findMany({
      where: {
        deletedAt: { not: null },
        board: { deletedAt: null, ...this.visibleWhere(actor) },
      },
      orderBy: { deletedAt: 'desc' },
      include: {
        board: {
          select: {
            id: true,
            name: true,
            scope: true,
            userId: true,
            siteId: true,
            groupId: true,
          },
        },
      },
    });
    return {
      boards: boards.filter((board) => canManage(board, actor)),
      cards: cards.filter(
        (card) =>
          card.createdById === actor.userId || canManage(card.board, actor),
      ),
    };
  }

  // ----------------------------------------------------------- maintenance

  /** Cards finished for a week leave the board; they stay in its archive. */
  async archiveFinished(now: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.client.kanbanCard.updateMany({
      where: {
        archivedAt: null,
        deletedAt: null,
        completedAt: {
          lt: new Date(now.getTime() - ARCHIVE_AFTER_DAYS * DAY_MS),
        },
        column: { isDone: true },
      },
      data: { archivedAt: now },
    });
    return count;
  }

  /** What stayed 30 days in the trash is deleted for good. */
  async purgeTrash(now: Date = new Date()): Promise<number> {
    const before = new Date(now.getTime() - TRASH_DAYS * DAY_MS);
    const boards = await this.prisma.client.kanbanBoard.deleteMany({
      where: { deletedAt: { lt: before } },
    });
    const cards = await this.prisma.client.kanbanCard.deleteMany({
      where: { deletedAt: { lt: before } },
    });
    return boards.count + cards.count;
  }
}
