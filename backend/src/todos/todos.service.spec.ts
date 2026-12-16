import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { TodosService } from './todos.service';
import type { TodoActor } from './todo-actor.service';

const who = (userId: number, role: string, groupIds = [4]): TodoActor => ({
  userId,
  role,
  siteIds: [1],
  siteId: 1,
  groupIds,
});

describe('TodosService.update', () => {
  const todoModel = {
    count: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    createMany: jest.fn(),
  };
  const groupModel = { findFirst: jest.fn() };
  const membershipModel = { findFirst: jest.fn() };
  const service = new TodosService({
    client: {
      todo: todoModel,
      group: groupModel,
      userGroupMembership: membershipModel,
      $transaction: (cb: (tx: unknown) => unknown) => cb({ todo: todoModel }),
    },
  } as never);

  const privateTodo = {
    id: 1,
    scope: 'PRIVATE',
    userId: 7,
    siteId: 1,
    parentId: null,
    recurrence: 'NONE',
    isCompleted: false,
  };
  const collectiveTodo = {
    id: 2,
    scope: 'COLLECTIVE',
    userId: 3,
    siteId: 1,
    parentId: null,
    recurrence: 'NONE',
    isCompleted: false,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    todoModel.update.mockResolvedValue({ groupId: null });
    groupModel.findFirst.mockResolvedValue({ id: 4 });
  });

  it('only sends the fields that were provided', async () => {
    todoModel.findUnique.mockResolvedValue(privateTodo);

    await service.update(1, { title: 'Renamed' }, who(7, 'USER'));

    expect(todoModel.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1 },
        data: expect.objectContaining({ title: 'Renamed' }),
      }),
    );
    const { data } = todoModel.update.mock.calls[0][0];
    expect(data.dueDate).toBeUndefined();
    expect(data.groupId).toBeUndefined();
  });

  it('clears the due date and the group when null is sent', async () => {
    todoModel.findUnique.mockResolvedValue(collectiveTodo);

    await service.update(
      2,
      { dueDate: null, groupId: null },
      who(3, 'MANAGER'),
    );

    const { data } = todoModel.update.mock.calls[0][0];
    expect(data).toMatchObject({ dueDate: null, groupId: null });
    expect(data.title).toBeUndefined();
    // Subtasks follow their parent out of the group.
    expect(todoModel.updateMany).toHaveBeenCalledWith({
      where: { parentId: 2 },
      data: { groupId: null },
    });
  });

  it('sets a due date', async () => {
    todoModel.findUnique.mockResolvedValue(privateTodo);

    await service.update(1, { dueDate: '2026-11-02' }, who(7, 'USER'));

    expect(todoModel.update.mock.calls[0][0].data.dueDate).toEqual(
      new Date('2026-11-02'),
    );
  });

  it("refuses editing someone else's private todo", async () => {
    todoModel.findUnique.mockResolvedValue(privateTodo);

    await expect(
      service.update(1, { title: 'x' }, who(99, 'SUPER_ADMIN')),
    ).rejects.toThrow(NotFoundException);
    expect(todoModel.update).not.toHaveBeenCalled();
  });

  it('refuses a standard user editing a collective todo', async () => {
    todoModel.findUnique.mockResolvedValue(collectiveTodo);

    await expect(
      service.update(2, { title: 'x' }, who(3, 'USER')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('lets a group member tick a collective todo', async () => {
    todoModel.findUnique.mockResolvedValue({ ...collectiveTodo, groupId: 4 });
    membershipModel.findFirst.mockResolvedValue({ userId: 8 });

    await service.update(2, { isCompleted: true }, who(8, 'USER'));

    expect(todoModel.update).toHaveBeenCalled();
  });

  it('lets anyone tick a site-wide collective todo', async () => {
    todoModel.findUnique.mockResolvedValue({
      ...collectiveTodo,
      groupId: null,
    });

    await service.update(2, { isCompleted: true }, who(8, 'USER'));

    expect(todoModel.update).toHaveBeenCalled();
  });

  it('refuses ticking a collective todo of a group the user is not in', async () => {
    todoModel.findUnique.mockResolvedValue({ ...collectiveTodo, groupId: 4 });

    await expect(
      service.update(2, { isCompleted: true }, who(8, 'USER', [])),
    ).rejects.toThrow(NotFoundException);
  });

  it('refuses a member changing more than the checkbox', async () => {
    todoModel.findUnique.mockResolvedValue({ ...collectiveTodo, groupId: 4 });
    membershipModel.findFirst.mockResolvedValue({ userId: 8 });

    await expect(
      service.update(
        2,
        { isCompleted: true, priority: 'URGENT' },
        who(8, 'USER'),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('reports a missing todo', async () => {
    todoModel.findUnique.mockResolvedValue(null);

    await expect(
      service.update(5, { title: 'x' }, who(7, 'USER')),
    ).rejects.toThrow(NotFoundException);
  });

  it('hides a todo from another site', async () => {
    todoModel.findUnique.mockResolvedValue({ ...collectiveTodo, siteId: 2 });

    await expect(
      service.update(2, { title: 'x' }, who(3, 'MANAGER')),
    ).rejects.toThrow(NotFoundException);
    expect(todoModel.update).not.toHaveBeenCalled();
  });

  it('refuses a group that is not in the site', async () => {
    todoModel.findUnique.mockResolvedValue(collectiveTodo);
    groupModel.findFirst.mockResolvedValue(null);

    await expect(
      service.update(2, { groupId: 99 }, who(3, 'MANAGER')),
    ).rejects.toThrow(NotFoundException);
    expect(todoModel.update).not.toHaveBeenCalled();
  });
});

describe('TodosService.remove', () => {
  const todoModel = { findUnique: jest.fn(), updateMany: jest.fn() };
  const service = new TodosService({ client: { todo: todoModel } } as never);

  beforeEach(() => jest.resetAllMocks());

  it('hides a todo from another site', async () => {
    todoModel.findUnique.mockResolvedValue({
      id: 2,
      scope: 'COLLECTIVE',
      userId: 3,
      siteId: 2,
    });

    await expect(service.remove(2, who(3, 'MANAGER'))).rejects.toThrow(
      NotFoundException,
    );
    expect(todoModel.updateMany).not.toHaveBeenCalled();
  });

  it('hides a todo of a team the manager is not in, unless they created it', async () => {
    const todo = {
      id: 2,
      scope: 'COLLECTIVE',
      userId: 3,
      siteId: 1,
      groupId: 9,
    };
    todoModel.findUnique.mockResolvedValue(todo);

    await expect(service.remove(2, who(5, 'MANAGER'))).rejects.toThrow(
      NotFoundException,
    );
    expect(todoModel.updateMany).not.toHaveBeenCalled();

    await service.remove(2, who(3, 'MANAGER'));
    expect(todoModel.updateMany).toHaveBeenCalledTimes(1);
  });

  it('moves the todo and its subtasks to the trash instead of deleting them', async () => {
    todoModel.findUnique.mockResolvedValue({
      id: 2,
      scope: 'PRIVATE',
      userId: 3,
      siteId: 1,
    });

    await service.remove(2, who(3, 'USER'));

    expect(todoModel.updateMany).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        OR: [{ id: { in: [2] } }, { parentId: { in: [2] } }],
      },
      data: { deletedAt: expect.any(Date) },
    });
  });
});

describe('TodosService subtasks and cleanup', () => {
  const todoModel = {
    count: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    create: jest.fn(),
    findMany: jest.fn(),
    createMany: jest.fn(),
    aggregate: jest.fn(),
  };
  const attachmentModel = { findMany: jest.fn().mockResolvedValue([]) };
  const service = new TodosService({
    client: {
      todo: todoModel,
      todoAttachment: attachmentModel,
      group: { findFirst: jest.fn() },
      userGroupMembership: { findFirst: jest.fn() },
      $transaction: (cb: (tx: unknown) => unknown) => cb({ todo: todoModel }),
    },
  } as never);

  const parent = {
    id: 10,
    scope: 'PRIVATE',
    userId: 7,
    siteId: 1,
    groupId: null,
    parentId: null,
    recurrence: 'NONE',
    spawnedNextAt: null,
    assigneeId: null,
    isCompleted: false,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    attachmentModel.findMany.mockResolvedValue([]);
    todoModel.update.mockResolvedValue({ groupId: null });
    todoModel.create.mockResolvedValue({ id: 99 });
    todoModel.aggregate.mockResolvedValue({ _max: { position: 2 } });
    todoModel.findMany.mockResolvedValue([]);
  });

  it('creates a subtask that inherits scope, owner and group from its parent', async () => {
    todoModel.findUnique.mockResolvedValue({
      ...parent,
      scope: 'COLLECTIVE',
      userId: 3,
      groupId: 4,
    });

    await service.create({ title: 'Step 1', parentId: 10 }, who(3, 'MANAGER'));

    expect(todoModel.create.mock.calls[0][0].data).toMatchObject({
      parentId: 10,
      scope: 'COLLECTIVE',
      userId: 3,
      groupId: 4,
      siteId: 1,
      // After the subtasks it already has.
      position: 3,
    });
  });

  it('creates the subtasks of a new todo with it, in order', async () => {
    await service.create(
      { title: 'Welcome', subtasks: ['Badge', 'Laptop'] },
      who(7, 'USER'),
    );

    expect(todoModel.create).toHaveBeenCalledTimes(1);
    expect(todoModel.create.mock.calls[0][0].data.subtasks.create).toEqual([
      expect.objectContaining({ title: 'Badge', position: 1, userId: 7 }),
      expect.objectContaining({ title: 'Laptop', position: 2, userId: 7 }),
    ]);
  });

  it('creates on another site of the person, never on a foreign one', async () => {
    const twoSites = { ...who(7, 'USER'), siteIds: [1, 2] };

    await service.create({ title: 'x', siteId: 2 }, twoSites);
    expect(todoModel.create.mock.calls[0][0].data.siteId).toBe(2);

    await expect(
      service.create({ title: 'x', siteId: 3 }, twoSites),
    ).rejects.toThrow(NotFoundException);
  });

  it('refuses a subtask of a subtask', async () => {
    todoModel.findUnique.mockResolvedValue({ ...parent, parentId: 5 });

    await expect(
      service.create({ title: 'x', parentId: 10 }, who(7, 'USER')),
    ).rejects.toThrow(BadRequestException);
  });

  it("refuses a subtask on someone else's private todo", async () => {
    todoModel.findUnique.mockResolvedValue(parent);

    await expect(
      service.create({ title: 'x', parentId: 10 }, who(99, 'USER')),
    ).rejects.toThrow(NotFoundException);
  });

  it('records who ticked a todo, and clears it when unticked', async () => {
    todoModel.findUnique.mockResolvedValue(parent);
    await service.update(10, { isCompleted: true }, who(7, 'USER'));
    expect(todoModel.update.mock.calls[0][0].data).toMatchObject({
      isCompleted: true,
      completedById: 7,
    });

    todoModel.findUnique.mockResolvedValue({ ...parent, isCompleted: true });
    await service.update(10, { isCompleted: false }, who(7, 'USER'));
    expect(todoModel.update.mock.calls[1][0].data).toMatchObject({
      completedAt: null,
      completedById: null,
    });
  });

  it('refuses to tick a todo with open subtasks, unless they are ticked with it', async () => {
    todoModel.findUnique.mockResolvedValue(parent);
    todoModel.count.mockResolvedValue(2);

    await expect(
      service.update(10, { isCompleted: true }, who(7, 'USER')),
    ).rejects.toThrow(ConflictException);
    expect(todoModel.update).not.toHaveBeenCalled();

    await service.update(
      10,
      { isCompleted: true, completeSubtasks: true },
      who(7, 'USER'),
    );
    expect(todoModel.updateMany).toHaveBeenCalledWith({
      where: { parentId: 10, isCompleted: false, deletedAt: null },
      data: expect.objectContaining({ isCompleted: true, completedById: 7 }),
    });
  });

  it('reopens the parent when one of its subtasks is unticked', async () => {
    todoModel.findUnique.mockResolvedValue({
      ...parent,
      id: 11,
      parentId: 10,
      isCompleted: true,
    });

    await service.update(11, { isCompleted: false }, who(7, 'USER'));

    expect(todoModel.updateMany).toHaveBeenCalledWith({
      where: { id: 10, isCompleted: true },
      data: { isCompleted: false, completedAt: null, completedById: null },
    });
  });

  it('re-arms the reminder when the due date changes', async () => {
    todoModel.findUnique.mockResolvedValue(parent);

    await service.update(10, { dueDate: '2026-12-01' }, who(7, 'USER'));

    expect(todoModel.update.mock.calls[0][0].data.reminderSentAt).toBeNull();
  });

  it('ticking a todo never creates another one (no recurrence in the todolist)', async () => {
    todoModel.findUnique.mockResolvedValue({ ...parent, recurrence: 'WEEKLY' });

    await service.update(10, { isCompleted: true }, who(7, 'USER'));

    expect(todoModel.create).not.toHaveBeenCalled();
    expect(todoModel.createMany).not.toHaveBeenCalled();
  });

  it('only lets managers clear completed collective todos', async () => {
    await expect(
      service.clearCompleted('COLLECTIVE', who(3, 'USER', [4])),
    ).rejects.toThrow(ForbiddenException);
    expect(todoModel.updateMany).not.toHaveBeenCalled();
  });

  it("clears only the user's own completed private todos, keeping those with work left", async () => {
    todoModel.findMany.mockResolvedValue([{ id: 4 }, { id: 5 }]);

    await service.clearCompleted('PRIVATE', who(7, 'USER', []), [4, 5, 6]);

    expect(todoModel.findMany.mock.calls[0][0].where.AND).toEqual([
      {
        deletedAt: null,
        isCompleted: true,
        completedAt: { gte: expect.any(Date) },
        parentId: null,
        id: { in: [4, 5, 6] },
        subtasks: { none: { isCompleted: false, deletedAt: null } },
      },
      { scope: 'PRIVATE', userId: 7 },
    ]);
    expect(todoModel.updateMany).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        OR: [{ id: { in: [4, 5] } }, { parentId: { in: [4, 5] } }],
      },
      data: { deletedAt: expect.any(Date) },
    });
  });
});
