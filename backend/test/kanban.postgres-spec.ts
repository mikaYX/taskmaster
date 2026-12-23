import 'reflect-metadata';
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { KanbanService } from '../src/kanban/kanban.service';
import { TodoActor } from '../src/todos/todo-actor.service';
import { PrismaService } from '../src/prisma';

/**
 * Runs the kanban boards against a real PostgreSQL: ordering, moves between columns,
 * cascades, trash and archive.
 *
 *   TASKMASTER_KANBAN_TEST_DATABASE_URL=postgresql://user:pwd@host/db
 *
 * The database must be a throwaway one: its name must end with taskmaster_kanban_test.
 */
const testUrl = process.env.TASKMASTER_KANBAN_TEST_DATABASE_URL;
const postgresTests = testUrl ? describe : describe.skip;

postgresTests('kanban boards against isolated PostgreSQL', () => {
  let client: PrismaClient;
  let pool: Pool;
  let service: KanbanService;
  let siteId: number;
  let groupId: number;
  let owner: number;
  let mate: number;
  let manager: number;
  let outsider: number;

  const actor = (
    userId: number,
    role = 'USER',
    groupIds: number[] = [],
  ): TodoActor => ({
    userId,
    role,
    siteIds: [siteId],
    siteId,
    groupIds,
  });
  const titles = (cards: { title: string }[]) => cards.map((c) => c.title);

  beforeAll(async () => {
    if (!new URL(testUrl!).pathname.endsWith('/taskmaster_kanban_test')) {
      throw new Error('Use a database named taskmaster_kanban_test');
    }
    pool = new Pool({ connectionString: testUrl });
    client = new PrismaClient({ adapter: new PrismaPg(pool) });
    const tag = randomUUID().slice(0, 8);
    siteId = (
      await client.site.create({ data: { name: `Kanban ${tag}`, code: tag } })
    ).id;
    groupId = (
      await client.group.create({ data: { name: `Team ${tag}`, siteId } })
    ).id;
    const makeUser = async (name: string, role: 'USER' | 'MANAGER') => {
      const user = await client.user.create({
        data: {
          username: `${name}-${tag}`,
          fullname: `${name} ${tag}`,
          email: `${name}-${tag}@example.com`,
          role,
        },
      });
      await client.userSiteAssignment.create({
        data: { userId: user.id, siteId, isDefault: true },
      });
      return user.id;
    };
    owner = await makeUser('owner', 'USER');
    mate = await makeUser('mate', 'USER');
    manager = await makeUser('manager', 'MANAGER');
    outsider = await makeUser('outsider', 'USER');
    for (const userId of [owner, mate]) {
      await client.userGroupMembership.create({ data: { userId, groupId } });
    }
    service = new KanbanService({ client } as unknown as PrismaService);
  });

  afterAll(async () => {
    await client?.$disconnect();
    await pool?.end();
  });

  it('makes a board with three columns, the last one done, and keeps it private', async () => {
    const board = await service.createBoard({ name: 'Mine' }, actor(owner));
    expect(board.columns.map((c) => [c.name, c.isDone])).toEqual([
      ['To do', false],
      ['In progress', false],
      ['Done', true],
    ]);
    expect(board.canManage).toBe(true);
    expect(
      (await service.listBoards(actor(outsider))).map((b) => b.id),
    ).not.toContain(board.id);
    await expect(
      service.getBoard(board.id, actor(mate, 'USER', [groupId])),
    ).rejects.toThrow('not found');
  });

  it('moves cards inside a column and between columns, keeping every position clean', async () => {
    const board = await service.createBoard({ name: 'Moves' }, actor(owner));
    const [todo, doing, done] = board.columns;
    const make = (title: string, columnId = todo.id) =>
      service.createCard({ title, columnId }, actor(owner));
    const a = await make('a');
    const b = await make('b');
    const c = await make('c');

    await service.moveCard(c.id, { columnId: todo.id, index: 0 }, actor(owner));
    let fresh = await service.getBoard(board.id, actor(owner));
    expect(titles(fresh.columns[0].cards)).toEqual(['c', 'a', 'b']);

    await service.moveCard(
      a.id,
      { columnId: doing.id, index: 5 },
      actor(owner),
    );
    fresh = await service.getBoard(board.id, actor(owner));
    expect(titles(fresh.columns[0].cards)).toEqual(['c', 'b']);
    expect(fresh.columns[0].cards.map((x) => x.position)).toEqual([0, 1]);
    expect(titles(fresh.columns[1].cards)).toEqual(['a']);

    // A done column finishes the card; leaving it opens the card again.
    const finished = await service.moveCard(
      b.id,
      { columnId: done.id, index: 0 },
      actor(owner),
    );
    expect(finished.completedAt).not.toBeNull();
    const reopened = await service.moveCard(
      b.id,
      { columnId: todo.id, index: 0 },
      actor(owner),
    );
    expect(reopened.completedAt).toBeNull();
  });

  it('only rewrites the cards that change place', async () => {
    const board = await service.createBoard({ name: 'Writes' }, actor(owner));
    const [todo, doing] = board.columns;
    const make = (title: string) =>
      service.createCard({ title, columnId: todo.id }, actor(owner));
    const a = await make('a');
    const b = await make('b');
    const c = await make('c');
    const stamp = async (id: number) =>
      (await client.kanbanCard.findUniqueOrThrow({ where: { id } })).updatedAt;
    const untouched = await stamp(a.id);

    await service.moveCard(c.id, { columnId: todo.id, index: 1 }, actor(owner));
    expect(await stamp(a.id)).toEqual(untouched);
    await service.moveCard(
      c.id,
      { columnId: doing.id, index: 0 },
      actor(owner),
    );
    expect(await stamp(a.id)).toEqual(untouched);

    const fresh = await service.getBoard(board.id, actor(owner));
    expect(titles(fresh.columns[0].cards)).toEqual(['a', 'b']);
    expect(fresh.columns[0].cards.map((x) => x.position)).toEqual([0, 1]);
    expect(await stamp(b.id)).not.toEqual(b.updatedAt);
  });

  it('keeps every place single when cards are moved at the same time', async () => {
    const board = await service.createBoard({ name: 'Rush' }, actor(owner));
    const [todo, doing] = board.columns;
    const cards = [];
    for (let i = 0; i < 8; i++) {
      cards.push(
        await service.createCard(
          { title: `n${i}`, columnId: todo.id },
          actor(owner),
        ),
      );
    }
    await Promise.all(
      cards.map((card, i) =>
        service.moveCard(
          card.id,
          { columnId: i % 2 ? doing.id : todo.id, index: 0 },
          actor(owner),
        ),
      ),
    );
    const fresh = await service.getBoard(board.id, actor(owner));
    for (const column of fresh.columns.slice(0, 2)) {
      expect(column.cards.map((x) => x.position)).toEqual([0, 1, 2, 3]);
    }
  });

  it('refuses a column of another board', async () => {
    const one = await service.createBoard({ name: 'One' }, actor(owner));
    const two = await service.createBoard({ name: 'Two' }, actor(owner));
    const card = await service.createCard(
      { title: 'x', columnId: one.columns[0].id },
      actor(owner),
    );
    await expect(
      service.moveCard(
        card.id,
        { columnId: two.columns[0].id, index: 0 },
        actor(owner),
      ),
    ).rejects.toThrow('same board');
  });

  it('shares a board with a team: members work on it, the others do not see it', async () => {
    const board = await service.createBoard(
      { name: 'Team', scope: 'TEAM', groupId },
      actor(owner, 'USER', [groupId]),
    );
    expect(board.siteId).toBe(siteId);
    const seen = (a: TodoActor) =>
      service.listBoards(a).then((rows) => rows.map((r) => r.id));
    expect(await seen(actor(mate, 'USER', [groupId]))).toContain(board.id);
    expect(await seen(actor(manager, 'MANAGER'))).toContain(board.id);
    expect(await seen(actor(outsider))).not.toContain(board.id);

    // A mate adds and moves cards, but does not shape the board.
    const card = await service.createCard(
      { title: 'together', columnId: board.columns[0].id, assigneeId: mate },
      actor(mate, 'USER', [groupId]),
    );
    expect(card.assignee?.id).toBe(mate);
    await expect(
      service.addColumn(
        board.id,
        { name: 'Nope' },
        actor(mate, 'USER', [groupId]),
      ),
    ).rejects.toThrow('creator or a manager');
    await service.addColumn(
      board.id,
      { name: 'Review' },
      actor(manager, 'MANAGER'),
    );

    // Only a person of the team can be in charge.
    await expect(
      service.createCard(
        { title: 'x', columnId: board.columns[0].id, assigneeId: outsider },
        actor(owner, 'USER', [groupId]),
      ),
    ).rejects.toThrow('not on this board');
    expect(
      (await service.members(board.id, actor(owner, 'USER', [groupId])))
        .map((u) => u.id)
        .sort(),
    ).toEqual([owner, mate].sort());
  });

  it('keeps the whole site for managers and the teams of a member to their own', async () => {
    await expect(
      service.createBoard({ name: 'Site', scope: 'SITE' }, actor(owner)),
    ).rejects.toThrow('Only managers');
    await expect(
      service.createBoard(
        { name: 'Other team', scope: 'TEAM', groupId },
        actor(outsider),
      ),
    ).rejects.toThrow('your own teams');
    const board = await service.createBoard(
      { name: 'Site', scope: 'SITE' },
      actor(manager, 'MANAGER'),
    );
    expect(
      (await service.listBoards(actor(outsider))).map((b) => b.id),
    ).toContain(board.id);
  });

  it('deletes a column only after moving its cards, and never the last one', async () => {
    const board = await service.createBoard({ name: 'Columns' }, actor(owner));
    const [todo, doing, done] = board.columns;
    await service.createCard(
      { title: 'stuck', columnId: doing.id },
      actor(owner),
    );

    await expect(
      service.deleteColumn(doing.id, undefined, actor(owner)),
    ).rejects.toThrow('Choose a column');
    await expect(
      service.deleteColumn(doing.id, 99999999, actor(owner)),
    ).rejects.toThrow('same board');
    await service.deleteColumn(doing.id, done.id, actor(owner));

    const fresh = await service.getBoard(board.id, actor(owner));
    expect(fresh.columns.map((c) => c.position)).toEqual([0, 1]);
    expect(titles(fresh.columns[1].cards)).toEqual(['stuck']);
    expect(fresh.columns[1].cards[0].completedAt).not.toBeNull();

    await service.deleteColumn(done.id, todo.id, actor(owner));
    await expect(
      service.deleteColumn(todo.id, undefined, actor(owner)),
    ).rejects.toThrow('at least one column');
  });

  it('reorders the columns', async () => {
    const board = await service.createBoard({ name: 'Order' }, actor(owner));
    const ids = board.columns.map((c) => c.id).reverse();
    await service.reorderColumns(board.id, ids, actor(owner));
    expect(
      (await service.getBoard(board.id, actor(owner))).columns.map((c) => c.id),
    ).toEqual(ids);
    await expect(
      service.reorderColumns(board.id, ids.slice(1), actor(owner)),
    ).rejects.toThrow('every column');
  });

  it('archives what has been done for a week, and gives it back', async () => {
    const board = await service.createBoard({ name: 'Archive' }, actor(owner));
    const card = await service.createCard(
      { title: 'old', columnId: board.columns[2].id },
      actor(owner),
    );
    const fresh = await service.createCard(
      { title: 'recent', columnId: board.columns[2].id },
      actor(owner),
    );
    await client.kanbanCard.update({
      where: { id: card.id },
      data: { completedAt: new Date(Date.now() - 8 * 24 * 3600 * 1000) },
    });

    expect(await service.archiveFinished()).toBeGreaterThanOrEqual(1);
    const shown = await service.getBoard(board.id, actor(owner));
    expect(titles(shown.columns[2].cards)).toEqual(['recent']);
    expect(titles(await service.listArchive(board.id, actor(owner)))).toEqual([
      'old',
    ]);

    await service.unarchiveCard(card.id, actor(owner));
    expect(
      titles(
        (await service.getBoard(board.id, actor(owner))).columns[2].cards,
      ).sort(),
    ).toEqual(['old', 'recent']);
    expect(fresh.archivedAt).toBeNull();
  });

  it('sends a deleted card and a deleted board to the trash, restores them, and purges after 30 days', async () => {
    const board = await service.createBoard({ name: 'Trash' }, actor(owner));
    const card = await service.createCard(
      { title: 'oops', columnId: board.columns[0].id },
      actor(owner),
    );

    await service.deleteCard(card.id, actor(owner));
    expect(
      titles((await service.getBoard(board.id, actor(owner))).columns[0].cards),
    ).toEqual([]);
    expect(
      (await service.listTrash(actor(owner))).cards.map((c) => c.id),
    ).toContain(card.id);
    await service.restoreCard(card.id, actor(owner));
    expect(
      titles((await service.getBoard(board.id, actor(owner))).columns[0].cards),
    ).toEqual(['oops']);

    await service.deleteBoard(board.id, actor(owner));
    await expect(service.getBoard(board.id, actor(owner))).rejects.toThrow(
      'not found',
    );
    expect(
      (await service.listTrash(actor(owner))).boards.map((b) => b.id),
    ).toContain(board.id);
    await service.restoreBoard(board.id, actor(owner));
    expect(
      (await service.getBoard(board.id, actor(owner))).columns[0].cards,
    ).toHaveLength(1);

    await service.deleteBoard(board.id, actor(owner));
    await client.kanbanBoard.update({
      where: { id: board.id },
      data: { deletedAt: new Date(Date.now() - 31 * 24 * 3600 * 1000) },
    });
    expect(await service.purgeTrash()).toBeGreaterThanOrEqual(1);
    expect(
      await client.kanbanCard.count({ where: { boardId: board.id } }),
    ).toBe(0);
  });
});
