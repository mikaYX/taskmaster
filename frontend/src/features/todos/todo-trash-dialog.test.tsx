import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TodoTrashDialog } from './todo-trash-dialog';

const actions = vi.hoisted(() => ({ restore: vi.fn(), purge: vi.fn() }));
const DAY = 24 * 60 * 60 * 1000;

vi.mock('@/hooks/use-todos', () => ({
    useTodoTrash: () => ({
        data: {
            retentionDays: 30,
            items: [
                {
                    id: 4,
                    title: 'Old order',
                    scope: 'PRIVATE',
                    deletedAt: new Date(Date.now() - 2 * DAY).toISOString(),
                    parent: { title: 'Purchases' },
                    site: { id: 1, name: 'Lyon' },
                },
            ],
        },
    }),
    useTrashAction: (action: 'restore' | 'purge') => ({ mutate: actions[action], isPending: false }),
}));

describe('TodoTrashDialog', () => {
    beforeEach(() => {
        actions.restore.mockReset();
        actions.purge.mockReset();
        render(<TodoTrashDialog open onOpenChange={vi.fn()} showSite />);
    });

    it('says where a todo comes from and how long it stays, and restores it', async () => {
        expect(screen.getByText('Subtask of “Purchases”, Private todo, Lyon, 28 days left')).toBeTruthy();

        await userEvent.click(screen.getByRole('button', { name: 'Restore “Old order”' }));
        expect(actions.restore).toHaveBeenCalledWith(4, expect.anything());
    });

    it('asks before deleting for good', async () => {
        await userEvent.click(screen.getByRole('button', { name: 'Delete “Old order” for good' }));
        expect(actions.purge).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole('button', { name: 'Delete for good' }));
        expect(actions.purge).toHaveBeenCalledWith(4, expect.anything());
    });
});
