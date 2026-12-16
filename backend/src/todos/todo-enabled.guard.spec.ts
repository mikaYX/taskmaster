import { NotFoundException } from '@nestjs/common';
import { TodoEnabledGuard } from './todo-enabled.guard';
import { TodosController } from './todos.controller';
import { TodoTemplatesController } from './todo-templates.controller';

describe('TodoEnabledGuard', () => {
  const guard = (value: unknown) =>
    new TodoEnabledGuard({
      getRawValue: jest.fn().mockResolvedValue(value),
    } as never);

  it('closes the API while the module is off', async () => {
    await expect(guard(true).canActivate()).resolves.toBe(true);
    await expect(guard(false).canActivate()).rejects.toThrow(NotFoundException);
  });

  it.each([TodosController, TodoTemplatesController])(
    'protects every route of %p',
    (controller) => {
      expect(Reflect.getMetadata('__guards__', controller)).toContain(
        TodoEnabledGuard,
      );
    },
  );
});
