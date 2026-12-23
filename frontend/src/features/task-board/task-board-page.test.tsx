import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardItem } from '@/api/types';
import { ApiError } from '@/api/http';
import { useAuthStore } from '@/stores/auth-store';
import { useUIStore } from '@/stores/ui-store';
import TaskBoardPage from './task-board-page';
import { saveTaskBoardPreferences } from './lib/task-board-utils';

const getBoard = vi.hoisted(() => vi.fn());
vi.mock('@/api/tasks', () => ({ tasksApi: { getBoard } }));

const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const item: BoardItem = {
    taskId: 1, taskName: 'Ronde', instanceDate: at(0).slice(0, 10), originalDate: at(0).slice(0, 10),
    periodStart: at(-1), periodEnd: at(3), status: 'RUNNING', periodicity: 'daily', isShifted: false,
    assignedUsers: [], assignedGroups: [],
};

const finished: BoardItem[] = [
    { ...item, taskId: 2, taskName: 'Validée', status: 'SUCCESS' },
    { ...item, taskId: 3, taskName: 'Manquée', status: 'MISSING' },
];

describe('TaskBoardPage', () => {
    beforeEach(() => {
        localStorage.clear();
        useAuthStore.setState({ isAuthenticated: true, isLoading: false, userId: 1, role: 'USER', sites: [] });
        useUIStore.setState({ isTvMode: false });
    });
    afterEach(cleanup);

    async function showFinished(role: 'SUPER_ADMIN' | 'MANAGER' | 'GUEST', isTvMode = false) {
        useAuthStore.setState({ role });
        useUIStore.setState({ isTvMode });
        saveTaskBoardPreferences({ showCompleted: true });
        getBoard.mockResolvedValue({ items: finished });
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={client}><MemoryRouter><TaskBoardPage /></MemoryRouter></QueryClientProvider>);
        await screen.findByText('Manquée');
    }

    it('lets a super admin correct a validated or missed occurrence, starting from its status', async () => {
        await showFinished('SUPER_ADMIN');
        expect(await screen.findAllByRole('button', { name: 'Edit' })).toHaveLength(2);
        fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
        const dialog = await screen.findByRole('dialog');
        const status = within(dialog).getByRole('combobox').textContent;
        expect(status).toMatch(/Missed|Missing/i);
    });

    it('offers no correction to a manager', async () => {
        await showFinished('MANAGER');
        expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    });

    it.each([
        ['the TV display', 'SUPER_ADMIN', true],
        ['a guest screen', 'GUEST', false],
    ] as const)('stays read-only on %s', async (_screen, role, isTvMode) => {
        await showFinished(role, isTvMode);
        expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    });

    it.each([
        ['somebody else closes the task', () => getBoard.mockResolvedValue({ items: [{ ...item, status: 'SUCCESS' }] })],
        ['the board cannot be refreshed', () => getBoard.mockRejectedValue(new ApiError(500, 'down'))],
    ])('keeps the report being typed when %s', async (_case, change) => {
        getBoard.mockResolvedValue({ items: [item] });
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={client}><MemoryRouter><TaskBoardPage /></MemoryRouter></QueryClientProvider>);

        fireEvent.click(await screen.findByRole('button', { name: /Mark Ronde as failed|fail/i }));
        const comment = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: /comment/i });
        fireEvent.change(comment, { target: { value: 'Door blocked' } });

        change();
        await act(async () => { await client.invalidateQueries({ queryKey: ['task-board'] }); });
        expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: /comment/i }).value).toBe('Door blocked');
    });
});
