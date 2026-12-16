import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoTemplate } from '@/api/todos';
import { TodoTemplatesDialog } from './todo-templates-dialog';

const save = vi.hoisted(() => vi.fn());
const shared: TodoTemplate = {
    id: 3,
    title: 'Welcome',
    description: 'Before day one',
    priority: 'HIGH',
    scope: 'COLLECTIVE',
    subtasks: ['Badge', 'Laptop'],
    userId: 9,
    siteId: 2,
    site: { id: 2, name: 'Lyon' },
};

vi.mock('@/hooks/use-todos', () => ({
    useTodoTemplates: () => ({ data: [shared] }),
    useSaveTodoTemplate: () => ({ mutate: save, isPending: false }),
    useDeleteTodoTemplate: () => ({ mutate: vi.fn(), isPending: false }),
}));

const show = (canShare: boolean) => {
    const onUse = vi.fn();
    render(<TodoTemplatesDialog open onOpenChange={vi.fn()} canShare={canShare} sites={[]} defaultSiteId={1} onUse={onUse} />);
    return onUse;
};

describe('TodoTemplatesDialog', () => {
    beforeEach(() => save.mockReset());

    it('lets everyone use a shared template, and only managers change it', async () => {
        const onUse = show(false);
        expect(screen.getByText('2 subtasks, The whole Lyon site')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Edit “Welcome”' })).toBeNull();

        await userEvent.click(screen.getByRole('button', { name: 'Use “Welcome”' }));
        expect(onUse).toHaveBeenCalledWith(shared);
    });

    it('creates one from a list of lines, without the empty ones', async () => {
        show(false);
        await userEvent.click(screen.getByRole('button', { name: 'New template' }));
        await userEvent.type(screen.getByLabelText('Title'), 'Closing');
        await userEvent.type(screen.getByLabelText('Subtasks'), 'Lights{Enter}{Enter}  Alarm ');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        expect(save.mock.calls[0][0]).toEqual({
            id: null,
            dto: { title: 'Closing', description: '', priority: 'NORMAL', subtasks: ['Lights', 'Alarm'], scope: 'PRIVATE', siteId: 1 },
        });
    });

    it('edits an existing one', async () => {
        show(true);
        await userEvent.click(screen.getByRole('button', { name: 'Edit “Welcome”' }));
        expect((screen.getByLabelText('Subtasks') as HTMLTextAreaElement).value).toBe('Badge\nLaptop');
        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        expect(save.mock.calls[0][0]).toMatchObject({ id: 3, dto: { title: 'Welcome', subtasks: ['Badge', 'Laptop'], scope: 'COLLECTIVE', siteId: 2 } });
    });
});
