import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Todo } from '@/api/todos';
import { TodoFab } from './todo-fab';

const create = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const summaryHook = vi.hoisted(() => vi.fn(() => ({ data: undefined })));
const fabTodos = vi.hoisted(() => ({ list: [] as unknown[] }));
const day = (offset: number) => {
    // Stored as UTC midnight of a day of the person's calendar.
    const d = new Date();
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + offset)).toISOString();
};
const base: Todo = {
    id: 1, title: 'x', isCompleted: false, completedAt: null, dueDate: null, scope: 'PRIVATE', priority: 'NORMAL',  description: null, dueTime: null, remindBeforeMinutes: null, position: 0, parentId: null,
    completedBy: null, assigneeId: null, assignee: null, groupId: null, userId: 1, createdAt: day(0),
};
const todos: Todo[] = [
    { ...base, id: 1, title: 'Relancer le devis', dueDate: day(-2) },
    { ...base, id: 2, title: 'Vérifier les sauvegardes', dueDate: day(0) },
    { ...base, id: 3, title: 'Préparer la réunion', dueDate: day(5) },
    { ...base, id: 4, title: 'Ranger le local' },
    { ...base, id: 5, title: 'Sous-tâche', parentId: 4 },
];

vi.mock('@/hooks/use-todos', () => ({
    useTodos: () => ({ data: fabTodos.list }),
    useCreateTodo: () => create,
    useUpdateTodo: () => ({ mutate: vi.fn() }),
    useDeleteTodo: () => ({ mutate: vi.fn() }),
    useTodoSummary: summaryHook,
}));
vi.mock('@/stores', () => ({
    useAuthStore: (selector: (s: { role: string; userId: number }) => unknown) => selector({ role: 'USER', userId: 1 }),
}));

async function open() {
    const user = userEvent.setup();
    render(
        <MemoryRouter>
            <TodoFab />
        </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'My todos' }));
    return user;
}

describe('TodoFab', () => {
    beforeEach(() => {
        fabTodos.list = todos;
        summaryHook.mockClear();
    });

    it('groups open tasks by when they are due, without subtasks', async () => {
        await open();

        const section = (name: RegExp) => within(screen.getByRole('region', { name }));
        expect(section(/Overdue/).getByText('Relancer le devis')).toBeTruthy();
        expect(section(/Today/).getByText('Vérifier les sauvegardes')).toBeTruthy();
        expect(section(/Upcoming/).getByText('Préparer la réunion')).toBeTruthy();
        expect(section(/No due date/).getByText('Ranger le local')).toBeTruthy();
        expect(screen.queryByText('Sous-tâche')).toBeNull();
        expect(screen.getByText('4 tasks in progress')).toBeTruthy();
    });

    it('reads the quick-add words in the title', async () => {
        const user = await open();

        await user.type(screen.getByLabelText('New private task...'), 'Appeler Paul !urgent');
        await user.click(screen.getByRole('button', { name: 'Add' }));

        expect(create.mutate).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'Appeler Paul', priority: 'URGENT', scope: 'PRIVATE' }),
            expect.anything(),
        );
    });

    it('keeps a time typed without a date: it means today', async () => {
        const user = await open();
        create.mutate.mockClear();

        await user.type(screen.getByLabelText('New private task...'), 'Appeler Paul @14h30');
        await user.click(screen.getByRole('button', { name: 'Add' }));

        expect(create.mutate.mock.calls[0][0]).toMatchObject({
            title: 'Appeler Paul',
            dueDate: day(0).slice(0, 10),
            dueTime: '14:30',
        });
    });

    it('lists only my private todos and the ones assigned to me in person', async () => {
        const person = { id: 2, username: 'paul', fullname: 'Paul' };
        fabTodos.list = [
            { ...base, id: 10, title: 'Ma tâche privée' },
            { ...base, id: 11, title: 'Attribuée à moi', scope: 'COLLECTIVE', assigneeId: 1, userId: 9 },
            { ...base, id: 12, title: 'Attribuée à Paul', scope: 'COLLECTIVE', assigneeId: 2, assignee: person, userId: 9 },
            { ...base, id: 13, title: 'Pour mon équipe seulement', scope: 'COLLECTIVE', groupId: 4, userId: 9 },
            { ...base, id: 14, title: 'Collectif non attribué', scope: 'COLLECTIVE', userId: 1 },
        ];
        await open();

        expect(screen.getByText('Ma tâche privée')).toBeTruthy();
        expect(screen.getByText('Attribuée à moi')).toBeTruthy();
        expect(screen.queryByText('Attribuée à Paul')).toBeNull();
        expect(screen.queryByText('Pour mon équipe seulement')).toBeNull();
        expect(screen.queryByText('Collectif non attribué')).toBeNull();
        expect(screen.getByText('2 tasks in progress')).toBeTruthy();
    });

    it('counts the badge on the same personal scope', () => {
        render(
            <MemoryRouter>
                <TodoFab />
            </MemoryRouter>,
        );
        // enabled, personal
        expect(summaryHook).toHaveBeenCalledWith(true, true);
    });

    it('opens a todo in the full page from the panel', async () => {
        fabTodos.list = [{ ...base, id: 21, title: 'À ouvrir' }];
        const user = await open();

        await user.click(screen.getByRole('button', { name: /Open “À ouvrir”/ }));

        expect(screen.queryByText('À ouvrir')).toBeNull(); // the panel closed and navigated
    });
});
