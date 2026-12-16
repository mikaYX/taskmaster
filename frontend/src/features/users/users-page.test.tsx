import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/lib/i18n';
import { UsersList } from './users-page';

const state = vi.hoisted(() => ({ sites: [] as Array<{ id: number; name: string }> }));

const assignment = (siteId: number, name: string) => ({ siteId, isDefault: true, site: { name, code: name } });

vi.mock('@/hooks/use-users', () => ({
    useUsers: () => ({
        isLoading: false,
        data: [
            { id: 1, username: 'marie@x.fr', fullname: 'Marie Dupont', email: 'marie@x.fr', role: 'USER', deletedAt: null, sites: [assignment(1, 'Paris'), assignment(2, 'Lyon')] },
            { id: 2, username: 'paul@x.fr', fullname: 'Paul Martin', email: 'paul@x.fr', role: 'MANAGER', deletedAt: null, sites: [] },
        ],
    }),
}));
vi.mock('@/hooks/use-sites', () => ({ useSites: () => ({ data: state.sites }) }));
vi.mock('./components/user-actions', () => ({ UserActions: () => null }));
vi.mock('./components/user-form-dialog', () => ({ UserFormDialog: () => null }));
vi.mock('./components/reset-password-dialog', () => ({ ResetPasswordDialog: () => null }));
vi.mock('./components/guest-link-dialog', () => ({ GuestLinkDialog: () => null }));

beforeEach(async () => {
    await i18n.changeLanguage('fr');
});

describe('UsersList sites', () => {
    it('shows the sites of each user and a site filter when there are several sites', () => {
        state.sites = [{ id: 1, name: 'Paris' }, { id: 2, name: 'Lyon' }];
        render(<UsersList />);

        expect(screen.getByText('Sites')).toBeTruthy();
        expect(screen.getByText('Paris')).toBeTruthy();
        expect(screen.getByText('Lyon')).toBeTruthy();
        expect(screen.getByText('Aucun site')).toBeTruthy();
        expect(screen.getByRole('combobox', { name: 'Filtrer par site' })).toBeTruthy();
    });

    it('keeps the list uncluttered with a single site', () => {
        state.sites = [{ id: 1, name: 'Paris' }];
        render(<UsersList />);

        expect(screen.queryByText('Sites')).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Filtrer par site' })).toBeNull();
    });
});

describe('UsersList filters', () => {
    it('finds people without minding accents or case, and clears the filters', async () => {
        const user = userEvent.setup();
        state.sites = [];
        render(<UsersList />);

        await user.type(screen.getByRole('searchbox'), 'MÁRIE dup');
        expect(screen.getByRole('button', { name: 'Marie Dupont' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Paul Martin' })).toBeNull();
        expect(screen.getByRole('button', { name: /^Tous 1$/ })).toBeTruthy();

        await user.type(screen.getByRole('searchbox'), 'zzz');
        await user.click(screen.getByRole('button', { name: 'Effacer les filtres' }));
        expect(screen.getByRole('button', { name: 'Paul Martin' })).toBeTruthy();
    });

    it('filters by role', async () => {
        const user = userEvent.setup();
        render(<UsersList />);

        await user.click(screen.getByRole('button', { name: /^Managers 1$/ }));
        expect(screen.getByRole('button', { name: 'Paul Martin' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Marie Dupont' })).toBeNull();
    });
});
