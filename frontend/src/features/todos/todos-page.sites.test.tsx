import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TodosPage } from './todos-page';

const create = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const idle = vi.hoisted(() => () => ({ mutate: vi.fn(), isPending: false }));
const update = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const clear = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const auth = vi.hoisted(() => ({ role: 'USER' }));
const teams = vi.hoisted(() => ({ list: [] as unknown[] }));
const list = vi.hoisted(() => {
    const todo = (id: number, title: string, siteId: number, site: string, description: string | null = null) => ({
        id, title, description, siteId, site: { id: siteId, name: site }, scope: 'PRIVATE', parentId: null, isCompleted: false,
        dueDate: null, dueTime: null, priority: 'NORMAL', assigneeId: null, groupId: null, createdAt: '2026-01-01T00:00:00.000Z',
    });
    return [
        { ...todo(3, 'Done in Nantes', 1, 'Nantes'), isCompleted: true },
        { ...todo(4, 'Done in Lyon', 2, 'Lyon'), isCompleted: true },
        todo(1, 'Order gloves', 1, 'Nantes', 'Référence du fournisseur'),
        todo(2, 'Call the lab', 2, 'Lyon'),
        { ...todo(20, 'Book a slot', 2, 'Lyon'), parentId: 2 },
        { ...todo(21, 'Find the number', 2, 'Lyon'), parentId: 2, isCompleted: true },
    ];
});

vi.mock('@/hooks/use-todos', () => ({
    useTodos: (scope: string) => ({ data: scope === 'PRIVATE' ? list : [], isLoading: false }),
    useCreateTodo: () => create,
    useUpdateTodo: () => update,
    useClearCompletedTodos: () => clear,
    useReorderTodos: idle,
    useDeleteTodo: idle,
    useTodoSummary: () => ({ data: undefined }),
    useDispatchTargets: () => ({ data: [] }),
    useMyTeams: () => ({ data: teams.list }),
    useTodoHistory: () => ({ data: undefined, isLoading: false }),
    useTodoPreferences: () => ({ data: undefined, isLoading: true }),
    useUpdateTodoPreferences: idle,
    useTodoTemplates: () => ({
        data: [{ id: 5, title: 'Welcome', description: 'Notes', priority: 'HIGH', scope: 'COLLECTIVE', subtasks: ['Badge', 'Laptop'], siteId: 2, site: { id: 2, name: 'Lyon' } }],
    }),
    useDeleteTodoTemplate: idle,
}));
vi.mock('@/hooks/use-push-notifications', () => ({ usePushNotifications: () => ({ isSupported: false }) }));
vi.mock('@/hooks/use-groups', () => ({ useGroups: () => ({ data: [] }) }));
vi.mock('@/hooks/use-users', () => ({ useUsers: () => ({ data: [] }) }));
vi.mock('@/hooks/use-public-branding', () => ({ usePublicBranding: () => ({ isLoading: false, getSettingAsBool: () => true }) }));
vi.mock('@/stores', () => {
    const state = {
        get role() {
            return auth.role;
        },
        userId: 1,
        sites: [
            { siteId: 1, siteName: 'Nantes', siteCode: 'NTE', isDefault: true },
            { siteId: 2, siteName: 'Lyon', siteCode: 'LYO', isDefault: false },
        ],
    };
    return { useAuthStore: (selector: (s: typeof state) => unknown) => selector(state) };
});

describe('TodosPage for someone on several sites', () => {
    // jsdom lacks what the Radix Select calls when it opens.
    beforeAll(() => {
        Element.prototype.hasPointerCapture ??= () => false;
        Element.prototype.releasePointerCapture ??= () => undefined;
        Element.prototype.scrollIntoView ??= () => undefined;
    });
    beforeEach(() => {
        create.mutate.mockReset();
        render(
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter>
                    <TodosPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
    });

    it('gathers the todos of every site, named, and filters them', async () => {
        const user = userEvent.setup();
        expect(screen.getByText('Nantes')).toBeTruthy();
        expect(screen.getByText('Lyon')).toBeTruthy();

        await user.click(screen.getByRole('combobox', { name: 'Filter by site' }));
        await user.click(screen.getByRole('option', { name: 'Lyon' }));

        expect(screen.getByText('Call the lab')).toBeTruthy();
        expect(screen.queryByText('Order gloves')).toBeNull();
    });

    it('does not complete a todo with open subtasks before saying so', async () => {
        const user = userEvent.setup();
        await user.click(screen.getByRole('checkbox', { name: /Call the lab/ }));

        expect(update.mutate).not.toHaveBeenCalled();
        const dialog = screen.getByRole('alertdialog', { name: '1 subtask left' });
        expect(dialog.textContent).toContain('Book a slot');
        expect(dialog.textContent).not.toContain('Find the number');

        await user.click(screen.getByRole('button', { name: 'Complete all' }));
        expect(update.mutate.mock.calls[0][0]).toEqual({ id: 2, dto: { isCompleted: true, completeSubtasks: true } });
    });

    it('asks before deleting, says what goes with it, and deletes nothing when cancelled', async () => {
        const user = userEvent.setup();
        const row = () => screen.getByText('Call the lab').closest('[data-todo-row]') as HTMLElement;

        await user.click(within(row()).getByRole('button', { name: 'Delete task' }));
        const dialog = screen.getByRole('alertdialog', { name: 'Delete this task?' });
        expect(dialog.textContent).toContain('“Call the lab” will be moved to the trash with its 2 subtasks.');
        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(screen.getByText('Call the lab')).toBeTruthy();

        await user.click(within(row()).getByRole('button', { name: 'Delete task' }));
        await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
        // Confirmed: it leaves the list (the toast then offers to undo, before the real deletion).
        expect(screen.queryByText('Call the lab')).toBeNull();
    });

    it('moves only the completed todos on screen to the trash', async () => {
        const user = userEvent.setup();
        await user.click(screen.getByRole('combobox', { name: 'Filter by site' }));
        await user.click(screen.getByRole('option', { name: 'Lyon' }));
        await user.click(screen.getByRole('button', { name: 'Move all to trash' }));

        expect(clear.mutate.mock.calls[0][0]).toEqual({ scope: 'PRIVATE', ids: [4] });
    });

    it('searches the notes too, with or without accents', async () => {
        await userEvent.type(screen.getByRole('searchbox'), 'reference');

        expect(screen.getByText('Order gloves')).toBeTruthy();
        expect(screen.queryByText('Call the lab')).toBeNull();
    });

    it('fills the form from a template, on the site it belongs to', async () => {
        const user = userEvent.setup();
        await user.click(screen.getByRole('button', { name: 'Templates' }));
        await user.click(screen.getByRole('button', { name: 'Use “Welcome”' }));
        await user.click(screen.getByRole('button', { name: 'Add' }));

        expect(create.mutate.mock.calls[0][0]).toMatchObject({
            title: 'Welcome',
            description: 'Notes',
            priority: 'HIGH',
            subtasks: ['Badge', 'Laptop'],
            siteId: 2,
            scope: 'PRIVATE',
        });
    });
});

describe('TodosPage for a manager', () => {
    it('makes a collective todo, which can be assigned, from a template shared with a site', async () => {
        auth.role = 'MANAGER';
        create.mutate.mockReset();
        const user = userEvent.setup();
        render(
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter>
                    <TodosPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );
        await user.click(screen.getByRole('button', { name: 'Templates' }));
        await user.click(screen.getByRole('button', { name: 'Use “Welcome”' }));

        expect(screen.getByRole('combobox', { name: 'Assigned to' })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Add' }));
        expect(create.mutate.mock.calls[0][0]).toMatchObject({ scope: 'COLLECTIVE', siteId: 2 });
    });
});

describe('TodosPage for a member of a team', () => {
    beforeAll(() => {
        Element.prototype.hasPointerCapture ??= () => false;
        Element.prototype.releasePointerCapture ??= () => undefined;
        Element.prototype.scrollIntoView ??= () => undefined;
    });

    it('creates a collective todo for their team, or for a person of it', async () => {
        auth.role = 'USER';
        teams.list = [
            {
                id: 7,
                name: 'Lab team',
                siteId: 2,
                memberCount: 2,
                members: [
                    { id: 1, fullname: 'Me Myself', username: 'me' },
                    { id: 9, fullname: 'Lea Martin', username: 'lea' },
                ],
            },
        ];
        create.mutate.mockReset();
        const user = userEvent.setup();
        render(
            <QueryClientProvider client={new QueryClient()}>
                <MemoryRouter>
                    <TodosPage />
                </MemoryRouter>
            </QueryClientProvider>,
        );

        await user.type(screen.getByRole('textbox', { name: /new task|title/i }), 'Count the pipettes');
        await user.click(screen.getByRole('combobox', { name: 'Type of the new task' }));
        await user.click(screen.getByRole('option', { name: /shared|collective/i }));
        // No whole-site choice: the team is picked, and the site follows the team.
        expect(screen.getByRole('combobox', { name: 'Team' })).toBeTruthy();
        expect(screen.queryByRole('combobox', { name: 'Site of the new task' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Add' }));
        expect(create.mutate.mock.calls[0][0]).toMatchObject({ scope: 'COLLECTIVE', groupId: 7, siteId: 2 });
        expect(create.mutate.mock.calls[0][0].assigneeId).toBeUndefined();
        teams.list = [];
    });
});
