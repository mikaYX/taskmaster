import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KanbanPage } from './kanban-page';

const settings = vi.hoisted(() => ({ enabled: true, loading: false }));
const move = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const createCard = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const createBoard = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const boards = vi.hoisted(() => ({ list: [] as unknown[] }));
const idle = vi.hoisted(() => () => ({ mutate: vi.fn(), isPending: false }));

const person = { id: 7, username: 'lea', fullname: 'Lea Martin', avatarUrl: null };
const card = (id: number, title: string, columnId: number, extra = {}) => ({
    id, boardId: 1, columnId, title, description: null, priority: 'NORMAL', dueDate: null, assigneeId: null,
    createdById: 1, position: id, completedAt: null, archivedAt: null, deletedAt: null, ...extra,
});
const board = vi.hoisted(() => ({
    id: 1, name: 'Launch', scope: 'TEAM', userId: 1, siteId: 1, groupId: 5, canManage: true,
    site: { id: 1, name: 'Nantes' }, group: { id: 5, name: 'Lab' },
    columns: [] as unknown[],
}));

vi.mock('@/hooks/use-public-branding', () => ({
    usePublicBranding: () => ({ isLoading: settings.loading, getSettingAsBool: () => settings.enabled }),
}));
vi.mock('@/hooks/use-kanban', () => ({
    useBoards: () => ({ data: boards.list, isLoading: false }),
    useBoard: () => ({ data: board, isLoading: false, isError: false }),
    useBoardMembers: () => ({ data: [person] }),
    useBoardArchive: () => ({ data: [], isLoading: false }),
    useKanbanTeams: () => ({ data: [{ id: 5, name: 'Lab', siteId: 1 }] }),
    useKanbanTrash: () => ({ data: { boards: [], cards: [] }, isLoading: false }),
    useCreateBoard: () => createBoard,
    useCreateCard: () => createCard,
    useMoveCard: () => move,
    useRenameBoard: idle,
    useDeleteBoard: idle,
    useAddColumn: idle,
    useUpdateColumn: idle,
    useDeleteColumn: idle,
    useReorderColumns: idle,
    useUpdateCard: idle,
    useArchiveCard: idle,
    useUnarchiveCard: idle,
    useDeleteCard: idle,
    useRestoreCard: idle,
    useRestoreBoard: idle,
}));
vi.mock('@/stores', () => {
    const state = { role: 'USER', sites: [{ siteId: 1, siteName: 'Nantes', siteCode: 'NTE', isDefault: true }] };
    return { useAuthStore: (selector: (s: typeof state) => unknown) => selector(state) };
});

const renderPage = () =>
    render(
        <MemoryRouter initialEntries={['/kanban']}>
            <Routes>
                <Route path="/kanban" element={<KanbanPage />} />
                <Route path="/" element={<p>home</p>} />
            </Routes>
        </MemoryRouter>,
    );

describe('KanbanPage', () => {
    beforeAll(() => {
        Element.prototype.hasPointerCapture ??= () => false;
        Element.prototype.releasePointerCapture ??= () => undefined;
        Element.prototype.scrollIntoView ??= () => undefined;
    });
    beforeEach(() => {
        settings.enabled = true;
        settings.loading = false;
        boards.list = [{ ...board, _count: { cards: 3 } }];
        board.columns = [
            { id: 10, boardId: 1, name: 'To do', position: 0, isDone: false, cards: [card(1, 'Order gloves', 10, { priority: 'URGENT', description: 'Notes', assignee: person, assigneeId: 7 }), card(2, 'Call the lab', 10)] },
            { id: 11, boardId: 1, name: 'Done', position: 1, isDone: true, cards: [card(3, 'Count pipettes', 11, { completedAt: '2026-12-01T00:00:00.000Z' })] },
        ];
        move.mutate.mockReset();
        createCard.mutate.mockReset();
        createBoard.mutate.mockReset();
    });

    it('goes back home while the module is off', () => {
        settings.enabled = false;
        renderPage();
        expect(screen.getByText('home')).toBeTruthy();
    });

    it('shows nothing before the settings are known', () => {
        settings.loading = true;
        settings.enabled = false;
        renderPage();
        expect(screen.queryByText('home')).toBeNull();
    });

    it('invites to make a first board when there is none', async () => {
        boards.list = [];
        renderPage();
        expect(screen.getByText('No board yet')).toBeTruthy();
        await userEvent.click(screen.getAllByRole('button', { name: 'New board' })[1]);
        expect(screen.getByRole('dialog', { name: 'New board' })).toBeTruthy();
    });

    it('shows the columns with their cards and their count', () => {
        renderPage();
        const todo = screen.getByRole('region', { name: 'To do' });
        expect(within(todo).getByText('Order gloves')).toBeTruthy();
        expect(within(todo).getByText('Call the lab')).toBeTruthy();
        const done = screen.getByRole('region', { name: 'Done' });
        expect(within(done).getByText('Count pipettes')).toBeTruthy();
        expect(within(done).getByLabelText('Done column')).toBeTruthy();
    });

    it('adds a card typed in the column', async () => {
        const user = userEvent.setup();
        renderPage();
        const todo = screen.getByRole('region', { name: 'To do' });
        await user.click(within(todo).getByRole('button', { name: 'Add a card' }));
        await user.type(within(todo).getByRole('textbox', { name: 'Title of the card' }), 'Book a room{enter}');
        expect(createCard.mutate.mock.calls[0][0]).toEqual({ columnId: 10, fields: { title: 'Book a room' } });
    });

    it('moves a card to another column from its menu, the way a phone does', async () => {
        const user = userEvent.setup();
        renderPage();
        await user.click(screen.getByRole('button', { name: 'Options of the card Call the lab' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Done' }));
        expect(move.mutate.mock.calls[0][0]).toMatchObject({ boardId: 1, cardId: 2, columnId: 11 });
    });

    it('lets a member who does not manage the board work on cards only', () => {
        board.canManage = false;
        renderPage();
        expect(screen.queryByRole('button', { name: 'Add a column' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Board options' })).toBeNull();
        expect(screen.getAllByRole('button', { name: 'Add a card' })).toHaveLength(2);
        board.canManage = true;
    });

    it('opens a card to edit it, with the people of the board', async () => {
        const user = userEvent.setup();
        renderPage();
        await user.click(screen.getByText('Order gloves'));
        const dialog = await screen.findByRole('dialog', { name: 'Edit the card' });
        expect((within(dialog).getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Order gloves');
        expect(within(dialog).getByRole('combobox', { name: 'In charge' }).textContent).toContain('Lea Martin');
    });
});
