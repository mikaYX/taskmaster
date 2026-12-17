import { NotFoundException } from '@nestjs/common';
import { KanbanEnabledGuard } from './kanban-enabled.guard';
import { KanbanController } from './kanban.controller';

describe('KanbanEnabledGuard', () => {
  const guard = (value: unknown) =>
    new KanbanEnabledGuard({
      getRawValue: jest.fn().mockResolvedValue(value),
    } as never);

  it('closes the API while the module is off', async () => {
    await expect(guard(true).canActivate()).resolves.toBe(true);
    await expect(guard(false).canActivate()).rejects.toThrow(NotFoundException);
  });

  it('protects every route of the controller', () => {
    expect(Reflect.getMetadata('__guards__', KanbanController)).toContain(
      KanbanEnabledGuard,
    );
  });
});
