import { BadRequestException } from '@nestjs/common';
import { receiptStore } from './__mocks__/receipt-store';
import { NotificationsService } from './notifications.service';

function setup() {
  const store = receiptStore();
  const client = {
    ...store,
    task: {
      findUnique: jest.fn(async () => ({ name: 'Task', siteId: 1 })),
    },
    taskEscalation: {
      findUnique: jest.fn(async () => null),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
    },
    notificationChannel: {
      findMany: jest.fn(async () => [{ id: 4, type: 'SLACK', config: '' }]),
    },
    user: {
      findMany: jest.fn(async () => []),
    },
    group: { findMany: jest.fn(async () => []) },
    status: { findUnique: jest.fn(async () => null) },
    correctiveAction: { findUnique: jest.fn(async () => null) },
  };
  const service = new NotificationsService(
    { client, isSuperAdmin: () => true } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, client, receipts: store.receipts };
}

describe('task escalation', () => {
  it('refuses to enable an escalation that would alert nobody', async () => {
    const { service, client } = setup();
    await expect(
      service.saveTaskEscalation(1, { enabled: true, delayHours: 4 }),
    ).rejects.toThrow(BadRequestException);
    expect(client.taskEscalation.upsert).not.toHaveBeenCalled();
  });

  it('keeps the activation date when an escalation is edited', async () => {
    const { service, client } = setup();
    await service.saveTaskEscalation(1, {
      enabled: true,
      delayHours: 4,
      channelIds: [4],
    });
    const [[call]] = client.taskEscalation.upsert.mock.calls as any;
    expect(call.update).not.toHaveProperty('enabledAt');
  });

  it('removes the escalation when it is switched off', async () => {
    const { service, client } = setup();
    await service.saveTaskEscalation(1, { enabled: false });
    expect(client.taskEscalation.deleteMany).toHaveBeenCalledWith({
      where: { taskId: 1 },
    });
  });

  it('sends to a team channel once, and again only after a failure', async () => {
    const { service, receipts } = setup();
    const send = jest
      .spyOn(service as any, 'sendToChannel')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const escalation = { taskId: 1, delayHours: 4, channelIds: [4] } as never;
    const context = {
      instanceDate: '2026-12-03',
      deadline: new Date('2026-12-03T08:00:00Z'),
      status: 'MISSING' as const,
    };
    await expect(
      service.dispatchEscalation(escalation, context),
    ).rejects.toThrow('offline');
    await service.dispatchEscalation(escalation, context);
    await service.dispatchEscalation(escalation, context);
    expect(send).toHaveBeenCalledTimes(2);
    expect(receipts).toHaveLength(1);
  });
});
