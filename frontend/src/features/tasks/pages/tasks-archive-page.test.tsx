import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/stores/auth-store';
import { TasksArchivePage } from './tasks-archive-page';

vi.mock('@/api/tasks', () => ({
    tasksApi: {
        getArchivedTasks: vi.fn().mockResolvedValue([{ id: 7, name: 'Old round', periodicity: 'daily', deletedAt: null }]),
    },
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

async function show(role: 'SUPER_ADMIN' | 'MANAGER' | 'USER') {
    useAuthStore.setState({ role });
    render(
        <QueryClientProvider client={new QueryClient()}>
            <TasksArchivePage />
        </QueryClientProvider>,
    );
    await screen.findByText('Old round');
}

afterEach(cleanup);

describe('restoring an archived task', () => {
    it('is offered to a super admin', async () => {
        await show('SUPER_ADMIN');
        expect(screen.getByRole('button', { name: 'taskArchive.restore' })).toBeDefined();
    });

    it.each(['MANAGER', 'USER'] as const)('is not offered to a %s, whom the API refuses', async (role) => {
        await show(role);
        expect(screen.queryByRole('button', { name: 'taskArchive.restore' })).toBeNull();
    });
});
