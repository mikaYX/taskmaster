import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateGroupDto, Group } from '@/api/types';
import i18n from '@/lib/i18n';
import { GroupFormDialog } from './group-form-dialog';

const state = vi.hoisted(() => ({ create: vi.fn(), add: vi.fn() }));
const on = (siteId: number) => [{ siteId, isDefault: true }];

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/use-sites', () => ({
    useSites: () => ({ isLoading: false, data: [{ id: 1, name: 'Paris' }, { id: 2, name: 'Lyon' }] }),
}));
vi.mock('@/hooks/use-users', () => ({
    useUsers: () => ({
        isLoading: false,
        data: [
            { id: 7, username: 'marie', fullname: 'Marie Dupont', role: 'USER', sites: on(1) },
            { id: 8, username: 'paul', fullname: 'Paul Martin', role: 'USER', sites: on(2) },
        ],
    }),
}));
vi.mock('@/hooks/use-groups', () => ({
    useCreateGroup: () => ({
        isPending: false,
        mutate: (dto: CreateGroupDto, { onSuccess }: { onSuccess: (group: Partial<Group>) => void }) => {
            state.create(dto);
            onSuccess({ id: 42 });
        },
    }),
    useUpdateGroup: () => ({ mutate: vi.fn(), isPending: false }),
    useAddGroupMembers: () => ({ mutateAsync: state.add, isPending: false }),
}));
vi.mock('@/stores/site-store', () => ({ useSiteStore: (pick: (s: unknown) => unknown) => pick({ currentSiteId: 1 }) }));

// Radix checkboxes and radios measure themselves inside a form.
globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

beforeEach(async () => {
    await i18n.changeLanguage('fr');
    state.create.mockReset();
    state.add.mockReset().mockResolvedValue(undefined);
});

describe('GroupFormDialog creation', () => {
    it('creates the group, adds the chosen people of its site, then closes', async () => {
        const user = userEvent.setup();
        const onOpenChange = vi.fn();
        render(<GroupFormDialog open onOpenChange={onOpenChange} onManageMembers={vi.fn()} />);

        await user.type(screen.getByLabelText('Nom du groupe'), 'Astreinte');
        expect(screen.queryByText('Paul Martin')).toBeNull();
        await user.click(screen.getByRole('checkbox', { name: /Marie Dupont/ }));
        await user.click(screen.getByRole('button', { name: 'Créer le groupe' }));

        await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
        // The members are added by a second call, once the group exists.
        expect(state.create).toHaveBeenCalledWith({ name: 'Astreinte', description: '', siteId: 1 });
        expect(state.add).toHaveBeenCalledWith({ id: 42, dto: { userIds: [7] } });
    });
});
