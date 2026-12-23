import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/stores/auth-store';
import { TaskRow } from './task-row';
import type { BoardItem } from '@/api/types';

const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: (message: string) => toastError(message) } }));
vi.mock('@/api/tasks', () => ({ tasksApi: { downloadProcedure: vi.fn().mockRejectedValue(new Error('gone')) } }));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en' } }),
}));

const finished: BoardItem = {
    taskId: 1,
    taskName: 'Panel check',
    instanceDate: '2026-10-16',
    originalDate: '2026-10-16',
    periodStart: '2026-10-16T08:00:00Z',
    periodEnd: '2026-10-16T18:00:00Z',
    status: 'SUCCESS',
    periodicity: 'daily',
    isShifted: false,
    assignedUsers: [],
    assignedGroups: [],
};

function show(role: 'SUPER_ADMIN' | 'MANAGER' | 'USER') {
    useAuthStore.setState({ role });
    const client = new QueryClient();
    render(
        <QueryClientProvider client={client}>
            <TaskRow item={finished} onStatusChange={vi.fn()} onAdminAction={vi.fn()} />
        </QueryClientProvider>,
    );
}

afterEach(cleanup);

describe('changing a finished status', () => {
    it('is offered to a super admin', () => {
        show('SUPER_ADMIN');
        expect(screen.getByRole('button', { name: 'common.edit' })).toBeDefined();
    });

    it.each(['MANAGER', 'USER'] as const)('is not offered to a %s, whom the API refuses', (role) => {
        show(role);
        expect(screen.queryByRole('button', { name: 'common.edit' })).toBeNull();
    });
});

describe('a task that closes within the hour', () => {
    it('shows the minutes left, and only then', () => {
        const client = new QueryClient();
        const row = (minutes: number) => (
            <QueryClientProvider client={client}>
                <TaskRow
                    item={{ ...finished, status: 'RUNNING', periodEnd: new Date(Date.now() + minutes * 60_000).toISOString() }}
                    onStatusChange={vi.fn()}
                />
            </QueryClientProvider>
        );
        const { rerender } = render(row(20));
        // Once beside the date, once under the title for phones.
        expect(screen.getAllByText('taskBoard.urgentIn')).toHaveLength(2);
        rerender(row(90));
        expect(screen.queryByText('taskBoard.urgentIn')).toBeNull();
    });
});

describe('a procedure that cannot be downloaded', () => {
    it('is reported, not only logged', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const client = new QueryClient();
        render(
            <QueryClientProvider client={client}>
                <TaskRow item={{ ...finished, procedureUrl: 'local:panel.pdf' }} onStatusChange={vi.fn()} />
            </QueryClientProvider>,
        );
        fireEvent.click(screen.getByTitle('taskBoard.downloadProcedure'));
        await waitFor(() => expect(toastError).toHaveBeenCalledWith('taskBoard.procedureDownloadFailed'));
    });
});
