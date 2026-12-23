// The application first: loading a service before it changes how the module cycles resolve.
import { createE2eApp } from './helpers/e2e-app';
import { PrismaService } from '../src/prisma/prisma.service';
import { TodosService } from '../src/todos/todos.service';

/** An announcement on its way when the server stops still finds the database open. */
describe('Todo announcements at shutdown (E2E)', () => {
  it('lets them finish before the database is closed', async () => {
    const app = await createE2eApp();
    const prisma = app.get(PrismaService);
    const todos = app.get(TodosService);
    let found: number | undefined;
    todos['inBackground']('probe', async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      found = await prisma.client.user.count();
    });

    await app.close();

    expect(found).toEqual(expect.any(Number));
  });
});
