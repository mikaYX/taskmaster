import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardItem } from '@/api/types';
import { ApiError } from '@/api/http';
import { useAuthStore } from '@/stores/auth-store';
import TaskBoardPage from './task-board-page';

const getBoard = vi.hoisted(() => vi.fn());
vi.mock('@/api/tasks', () => ({ tasksApi: { getBoard } }));

const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const item: BoardItem = {
    taskId: 1, taskName: 'Ronde', instanceDate: at(0).slice(0, 10), originalDate: at(0).slice(0, 10),
    periodStart: at(-1), periodEnd: at(3), status: 'RUNNING', periodicity: 'daily', isShifted: false,
    assignedUsers: [], assignedGroups: [],
};

describe('TaskBoardPage', () => {
    beforeEach(() => {
        localStorage.clear();
        useAuthStore.setState({ isAuthenticated: true, isLoading: false, userId: 1, role: 'USER', sites: [] });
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
