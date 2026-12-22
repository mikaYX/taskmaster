import { PlanningRulesSinceService } from './planning-rules-since.service';

const setup = (known: unknown, tasks: number) => {
  const createMany = jest.fn();
  const client = {
    config: { findUnique: jest.fn().mockResolvedValue(known), createMany },
    task: { count: jest.fn().mockResolvedValue(tasks) },
  };
  return {
    createMany,
    service: new PlanningRulesSinceService({ client } as never),
  };
};
const written = (mock: jest.Mock) =>
  +new Date(mock.mock.calls[0][0].data[0].value);

describe('PlanningRulesSinceService', () => {
  it('protects the history of an installation in use, once', async () => {
    const first = setup(null, 3);
    await first.service.onModuleInit();
    expect(Date.now() - written(first.createMany)).toBeLessThan(5000);

    const later = setup({ value: '2026-12-22T00:00:00Z' }, 3);
    await later.service.onModuleInit();
    expect(later.createMany).not.toHaveBeenCalled();
  });

  it('has nothing to protect on a new installation', async () => {
    const { service, createMany } = setup(null, 0);
    await service.onModuleInit();
    expect(written(createMany)).toBe(0);
  });
});
