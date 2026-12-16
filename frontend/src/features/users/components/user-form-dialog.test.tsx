import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@/api/types';
import i18n from '@/lib/i18n';
import { UserFormDialog } from './user-form-dialog';

const state = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/use-sites', () => ({
    useSites: () => ({ isLoading: false, data: [{ id: 1, name: 'Paris' }, { id: 2, name: 'Lyon' }] }),
}));
vi.mock('@/hooks/use-users', () => ({
    useCreateUser: () => ({ mutate: state.create, isPending: false }),
    useUpdateUser: () => ({ mutate: state.update, isPending: false }),
    useCredentialsEmailAvailable: () => ({ data: { available: false }, isSuccess: true, isError: false }),
}));
vi.mock('@/hooks/use-groups', () => ({
    useGroups: () => ({
        isLoading: false,
        data: [
            { id: 10, name: 'Maintenance', siteId: 1 },
            { id: 11, name: 'Cuisine', siteId: 2 },
        ],
    }),
}));
vi.mock('@/stores/auth-store', () => ({ useIsSuperAdmin: () => true }));
vi.mock('@/stores/site-store', () => ({ useSiteStore: (pick: (s: unknown) => unknown) => pick({ currentSiteId: null }) }));

// Radix checkboxes and radios measure themselves inside a form.
globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

beforeEach(async () => {
    await i18n.changeLanguage('fr');
    state.create.mockReset();
    state.update.mockReset();
});

const groupsBox = () => within(screen.getByRole('group', { name: /Groupes/ }));

describe('UserFormDialog creation', () => {
    it('offers the groups of the ticked sites and sends sites, groups and role', async () => {
        const user = userEvent.setup();
        render(<UserFormDialog open onOpenChange={vi.fn()} />);

        await user.type(screen.getByLabelText('Prénom'), 'Marie');
        await user.type(screen.getByLabelText('Nom'), 'Dupont');
        await user.type(screen.getByLabelText('Adresse email'), 'Marie@example.com');
        await user.click(screen.getByRole('radio', { name: 'Manager' }));

        expect(groupsBox().queryByRole('checkbox', { name: 'Cuisine' })).toBeNull();
        await user.click(screen.getByRole('checkbox', { name: 'Lyon' }));
        await user.click(groupsBox().getByRole('checkbox', { name: 'Cuisine' }));
        await user.click(screen.getByRole('button', { name: "Créer l'utilisateur" }));

        await waitFor(() => expect(state.create).toHaveBeenCalled());
        expect(state.create.mock.calls[0][0]).toMatchObject({
            username: 'marie@example.com',
            role: 'MANAGER',
            siteIds: [1, 2],
            groupIds: [11],
        });
    });

    it('does not send the group of a site that was unticked', async () => {
        const user = userEvent.setup();
        render(<UserFormDialog open onOpenChange={vi.fn()} />);

        await user.type(screen.getByLabelText('Prénom'), 'Marie');
        await user.type(screen.getByLabelText('Nom'), 'Dupont');
        await user.type(screen.getByLabelText('Adresse email'), 'marie@example.com');
        await user.click(screen.getByRole('checkbox', { name: 'Maintenance' }));
        await user.click(screen.getByRole('checkbox', { name: 'Lyon' }));
        await user.click(screen.getByRole('checkbox', { name: 'Paris' }));
        await user.click(screen.getByRole('button', { name: "Créer l'utilisateur" }));

        await waitFor(() => expect(state.create).toHaveBeenCalled());
        expect(state.create.mock.calls[0][0]).toMatchObject({ siteIds: [2], groupIds: undefined });
    });
});

describe('UserFormDialog edition', () => {
    const account = {
        id: 5,
        username: 'marie',
        email: 'marie@example.com',
        fullname: 'Marie Dupont',
        role: 'USER',
        // Group 99 belongs to a site the caller does not see.
        groupIds: [10, 99],
        sites: [{ siteId: 1, isDefault: true, site: { name: 'Paris', code: 'P' } }],
    } as unknown as User;

    it('starts from the account and changes its sites and groups, keeping the groups it cannot list', async () => {
        const user = userEvent.setup();
        render(<UserFormDialog open onOpenChange={vi.fn()} userToEdit={account} />);

        expect((screen.getByLabelText('Adresse email') as HTMLInputElement).value).toBe('marie@example.com');
        await user.click(screen.getByRole('checkbox', { name: 'Lyon' }));
        await user.click(screen.getByRole('checkbox', { name: 'Cuisine' }));
        await user.click(screen.getByRole('checkbox', { name: 'Maintenance' }));
        await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

        await waitFor(() => expect(state.update).toHaveBeenCalled());
        const { dto } = state.update.mock.calls[0][0];
        expect(dto.siteIds).toEqual([1, 2]);
        expect([...dto.groupIds].sort()).toEqual([11, 99]);
    });

    it('refuses to leave the account without any site', async () => {
        const user = userEvent.setup();
        render(<UserFormDialog open onOpenChange={vi.fn()} userToEdit={account} />);

        await user.click(screen.getByRole('checkbox', { name: 'Paris' }));
        await user.click(screen.getByRole('button', { name: 'Enregistrer' }));

        expect(await screen.findByText('Sélectionnez au moins un site')).toBeTruthy();
        expect(state.update).not.toHaveBeenCalled();
    });
});
