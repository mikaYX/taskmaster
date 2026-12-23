import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Task } from '@/api/types';
import { TaskAssignmentsSheet } from './task-assignments-sheet';

const mutation = vi.hoisted(() => () => ({ mutate: vi.fn(), isPending: false }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    Trans: () => null,
    initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@/hooks/use-tasks', () => ({
    useAssignUsers: mutation,
    useUnassignUsers: mutation,
    useAssignGroups: mutation,
    useUnassignGroups: mutation,
}));
vi.mock('@/hooks/use-users', () => ({
    useUsers: () => ({
        data: [
            { id: 1, username: 'ana', fullname: 'Ana', deletedAt: null, role: 'USER', sites: [{ siteId: 1 }] },
            { id: 2, username: 'bea', fullname: 'Bea', deletedAt: null, role: 'USER', sites: [{ siteId: 2 }] },
            { id: 3, username: 'root', fullname: 'Root', deletedAt: null, role: 'SUPER_ADMIN', sites: [] },
        ],
    }),
}));
vi.mock('@/hooks/use-groups', () => ({ useGroups: () => ({ data: [] }) }));

const task = {
    id: 9,
    name: 'Fridge',
    siteId: 1,
    assignedUserIds: [8],
    assignedGroupIds: [6],
    // Of another site: the directory does not list them.
    assignedUsers: [{ id: 8, username: 'noa', fullname: 'Noa' }],
    assignedGroups: [{ id: 6, name: 'Night shift' }],
} as unknown as Task;

describe('TaskAssignmentsSheet', () => {
    // What the Radix list needs and jsdom lacks.
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.scrollIntoView = () => undefined;

    it('shows who is assigned, even when the directory does not list them', async () => {
        render(<TaskAssignmentsSheet task={task} open onOpenChange={() => undefined} />);
        expect(screen.getByText('Noa')).toBeDefined();
        await userEvent.click(screen.getByRole('tab', { name: /taskAssignments.groupsTab/ }));
        expect(screen.getByText('Night shift')).toBeDefined();
    });

    it('only offers the people of the site of the task, and super administrators', async () => {
        render(<TaskAssignmentsSheet task={task} open onOpenChange={() => undefined} />);
        await userEvent.click(screen.getByRole('combobox'));
        expect(screen.getByRole('option', { name: 'Ana' })).toBeDefined();
        expect(screen.getByRole('option', { name: 'Root' })).toBeDefined();
        expect(screen.queryByRole('option', { name: 'Bea' })).toBeNull();
    });
});
