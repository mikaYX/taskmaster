import type { PrismaService } from '../prisma';
import type { NotificationsService } from '../notifications/notifications.service';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { CorrectiveValidationService } from './corrective-validation.service';
import { resolveNewValidation } from './corrective-validator';

const assignee = { sub: 1, role: 'USER' } as JwtPayload;
const validator = { sub: 2, role: 'USER' } as JwtPayload;
const manager = { sub: 3, role: 'MANAGER' } as JwtPayload;

function setup(overrides: Record<string, unknown> = {}) {
  const action = {
    id: 5,
    state: 'OPEN',
    updatedAt: new Date(),
    needsValidation: true,
    assigneeId: 1,
    assigneeGroup: null,
    validatorId: 2,
    validatorGroup: null,
    submittedById: null as number | null,
    history: [],
    task: { siteId: 1 },
    ...overrides,
  };
  const client = {
    correctiveAction: {
      findFirst: jest.fn().mockResolvedValue(action),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ username: 'someone' }),
      findFirst: jest.fn().mockResolvedValue({ id: 9 }),
    },
    group: { findFirst: jest.fn().mockResolvedValue(null) },
    userGroupMembership: { count: jest.fn().mockResolvedValue(1) },
    taskActionValidation: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const prisma = {
    client,
    buildSiteFilter: () => ({ siteId: 1 }),
    getUserSiteIds: () => [1],
  } as unknown as PrismaService;
  const notify = jest.fn();
  const service = new CorrectiveValidationService(prisma, {
    notifyActionValidation: notify,
  } as unknown as NotificationsService);
  const written = () => client.correctiveAction.updateMany.mock.calls[0][0];
  return { service, client, prisma, notify, written };
}

describe('validation of corrective actions', () => {
  it('submits an open action and tells the validator', async () => {
    const { service, notify, written } = setup();
    await service.submit(5, { resolution: 'Replaced' }, assignee);
    expect(written().data).toMatchObject({
      state: 'PENDING',
      submittedById: 1,
      history: [expect.objectContaining({ event: 'SUBMITTED' })],
    });
    expect(notify).toHaveBeenCalledWith(5, 'SUBMITTED', 1);
  });

  it('refuses a submission from someone who is not doing the action', async () => {
    const { service } = setup();
    await expect(
      service.submit(5, { resolution: 'x' }, validator),
    ).rejects.toThrow('Only the assignee');
  });

  it('only lets the validator decide, never on their own submission', async () => {
    await expect(
      setup({ state: 'PENDING', submittedById: 1 }).service.approve(5, manager),
    ).rejects.toThrow('Only the validator');
    await expect(
      setup({ state: 'PENDING', submittedById: 2 }).service.approve(
        5,
        validator,
      ),
    ).rejects.toThrow('your own submission');
    await expect(setup().service.approve(5, validator)).rejects.toThrow(
      'not awaiting',
    );
  });

  it('lets a member of the validating team approve, unless the team is deleted', async () => {
    const team = (deletedAt: Date | null) =>
      setup({
        state: 'PENDING',
        validatorId: null,
        validatorGroup: { deletedAt, members: [{ userId: 2 }] },
      });
    const alive = team(null);
    await alive.service.approve(5, validator);
    expect(alive.written().data).toMatchObject({ state: 'CLOSED' });
    await expect(
      team(new Date()).service.approve(5, validator),
    ).rejects.toThrow('Only the validator');
  });

  it('sends a refused action back to open, with what has to change', async () => {
    const { service, notify, written } = setup({
      state: 'PENDING',
      submittedById: 1,
    });
    await service.reject(
      5,
      { reason: 'Incomplete', title: 'Replace the seal', dueDate: '' },
      validator,
    );
    expect(written().data).toMatchObject({
      state: 'OPEN',
      title: 'Replace the seal',
      dueDate: null,
      submittedById: null,
      history: [
        expect.objectContaining({ event: 'REJECTED', comment: 'Incomplete' }),
      ],
    });
    expect(notify).toHaveBeenCalledWith(5, 'REJECTED', 2);
  });

  it('reports a conflict when the action changed meanwhile', async () => {
    const { service, client, notify } = setup();
    client.correctiveAction.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.submit(5, { resolution: 'x' }, assignee),
    ).rejects.toThrow('just changed');
    expect(notify).not.toHaveBeenCalled();
  });

  it('leaves an action without validation to the ordinary closing', async () => {
    await expect(
      setup({ needsValidation: false }).service.submit(
        5,
        { resolution: 'x' },
        assignee,
      ),
    ).rejects.toThrow('needs no validation');
  });

  it('reserves the change of validator to managers', async () => {
    const { service, written } = setup();
    await expect(
      service.setValidator(5, { validatorId: 9 }, assignee),
    ).rejects.toThrow();
    await service.setValidator(5, { validatorId: 9 }, manager);
    expect(written().data).toEqual({ validatorId: 9, validatorGroupId: null });
  });
});

describe('validator of a new corrective action', () => {
  const task = { id: 7, siteId: 1 };

  it('asks for none unless chosen', async () => {
    const { prisma } = setup();
    await expect(resolveNewValidation(prisma, task, {}, {})).resolves.toEqual(
      {},
    );
  });

  it('lets the task impose its own over the one sent', async () => {
    const { prisma, client } = setup();
    client.taskActionValidation.findUnique.mockResolvedValue({
      validatorId: null,
      validatorGroupId: 4,
    });
    await expect(
      resolveNewValidation(prisma, task, { validatorId: 9 }, {}),
    ).resolves.toEqual({
      needsValidation: true,
      validatorId: null,
      validatorGroupId: 4,
    });
  });

  it('refuses the person doing the action, an outsider and two validators', async () => {
    const { prisma, client } = setup();
    await expect(
      resolveNewValidation(prisma, task, { validatorId: 9 }, { assigneeId: 9 }),
    ).rejects.toThrow('must differ');
    await expect(
      resolveNewValidation(
        prisma,
        task,
        { validatorId: 9, validatorGroupId: 4 },
        {},
      ),
    ).rejects.toThrow('one validator');
    client.user.findFirst.mockResolvedValue(null);
    await expect(
      resolveNewValidation(prisma, task, { validatorId: 9 }, {}),
    ).rejects.toThrow('manager or a team');
  });
});

describe('a validating team nobody could answer for', () => {
  it('is refused when it has no other active member', async () => {
    const { prisma, client } = setup();
    client.group.findFirst.mockResolvedValue({ id: 4 });
    client.userGroupMembership.count.mockResolvedValue(0);
    await expect(
      resolveNewValidation(
        prisma,
        { id: 1, siteId: 1 },
        { validatorGroupId: 4 },
        { assigneeId: 1 },
      ),
    ).rejects.toThrow('active member');
    expect(client.userGroupMembership.count).toHaveBeenCalledWith({
      where: { groupId: 4, user: { deletedAt: null, id: { not: 1 } } },
    });
  });

  it('cannot be left with only the new assignee on a refusal', async () => {
    const { service, client } = setup({
      state: 'PENDING',
      validatorId: null,
      validatorGroupId: 4,
      validatorGroup: { deletedAt: null, members: [{ userId: 2 }] },
    });
    client.group.findFirst.mockResolvedValue({ id: 4 });
    client.userGroupMembership.count.mockResolvedValue(0);
    await expect(
      service.reject(5, { reason: 'Again', assigneeId: 9 }, validator),
    ).rejects.toThrow('active member');
    expect(client.correctiveAction.updateMany).not.toHaveBeenCalled();
  });

  it('keeps a refusal from handing the action to its validator', async () => {
    const { service } = setup({ state: 'PENDING', submittedById: 1 });
    await expect(
      service.reject(5, { reason: 'Again', assigneeId: 2 }, validator),
    ).rejects.toThrow('must differ');
  });
});
