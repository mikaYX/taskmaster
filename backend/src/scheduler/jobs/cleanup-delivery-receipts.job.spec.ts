import { CleanupDeliveryReceiptsJob } from './cleanup-delivery-receipts.job';

describe('CleanupDeliveryReceiptsJob', () => {
  const deleteMany = jest.fn().mockResolvedValue({ count: 3 });
  const job = new CleanupDeliveryReceiptsJob(
    { client: { notification: { deleteMany } } } as never,
    { register: jest.fn() } as never,
  );

  it('removes only the receipts older than any job looks back', async () => {
    jest.useFakeTimers({ now: new Date('2027-06-01T00:00:00Z') });
    await job.execute();
    jest.useRealTimers();

    const { sentAt } = deleteMany.mock.calls[0][0].where;
    // 400 days: the reminder and escalation jobs read occurrences up to 366 days old.
    expect(sentAt.lt).toEqual(new Date('2026-04-27T00:00:00Z'));
    // Rows without a date are not touched.
    expect(sentAt.gt).toEqual(new Date(0));
  });
});
