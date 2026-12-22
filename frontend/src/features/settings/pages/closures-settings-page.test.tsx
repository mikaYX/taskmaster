import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closuresApi, type Closure } from '@/api/closures';
import { ClosuresSettingsPage } from './closures-settings-page';

const auth = vi.hoisted(() => ({ role: 'SUPER_ADMIN' }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string, values?: { label?: string }) => (values?.label ? `${key} ${values.label}` : key) }),
    initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@/stores/auth-store', () => ({ useAuthStore: (select: (s: { role: string }) => unknown) => select({ role: auth.role }) }));
vi.mock('@/hooks/use-sites', () => ({ useSites: () => ({ data: [{ id: 1, name: 'Paris' }] }) }));
vi.mock('@/hooks/use-groups', () => ({ useGroups: () => ({ data: [{ id: 7, name: 'Maintenance' }] }) }));
vi.mock('@/api/closures', () => ({ closuresApi: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() } }));

const closure = (over: Partial<Closure>): Closure => ({
    id: 1,
    label: 'Noël',
    startDate: '2026-12-24',
    endDate: '2027-01-01',
    site: null,
    group: null,
    state: 'upcoming',
    today: '2026-12-22',
    canManage: true,
    ...over,
});
const open = (rows: Closure[]) => {
    vi.mocked(closuresApi.list).mockResolvedValue(rows);
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <ClosuresSettingsPage />
        </QueryClientProvider>,
    );
};

describe('ClosuresSettingsPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        auth.role = 'SUPER_ADMIN';
    });

    it('groups the closures and only offers what can be done', async () => {
        open([
            closure({}),
            closure({ id: 2, label: 'Travaux', startDate: '2026-12-20', state: 'current' }),
            closure({ id: 3, label: 'Inventaire', state: 'past', startDate: '2026-01-05', endDate: '2026-01-06' }),
            closure({ id: 4, label: 'Site', site: { id: 1, name: 'Paris' }, canManage: false }),
        ]);
        expect(await screen.findByRole('button', { name: 'closures.delete Noël' })).toBeDefined();
        expect(screen.getByRole('button', { name: 'closures.end Travaux' })).toBeDefined();
        const past = within(screen.getByRole('region', { name: 'closures.state.past' }));
        expect(past.getByRole('button', { name: 'closures.edit Inventaire' })).toBeDefined();
        expect(past.queryByRole('button', { name: 'closures.delete Inventaire' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'closures.edit Site' })).toBeNull();
    });

    it('only offers a manager the choice of a team', async () => {
        auth.role = 'MANAGER';
        open([]);
        await userEvent.click(await screen.findByRole('button', { name: 'closures.add' }));
        expect(screen.queryByLabelText('closures.form.scope')).toBeNull();
        expect(screen.getByLabelText('closures.form.team')).toBeDefined();
    });

    it('renames a closure under way without sending its dates', async () => {
        vi.mocked(closuresApi.update).mockResolvedValue(closure({}));
        open([closure({ startDate: '2026-12-20', state: 'current' })]);
        await userEvent.click(await screen.findByRole('button', { name: 'closures.edit Noël' }));
        expect((screen.getByLabelText('closures.form.start') as HTMLButtonElement).disabled).toBe(true);
        const name = screen.getByLabelText('closures.form.label');
        await userEvent.clear(name);
        await userEvent.type(name, 'Congés');
        await userEvent.click(screen.getByRole('button', { name: 'closures.form.save' }));
        await waitFor(() => expect(closuresApi.update).toHaveBeenCalledWith(1, { label: 'Congés' }));
    });

    it('asks before deleting', async () => {
        vi.mocked(closuresApi.remove).mockResolvedValue({ ended: false });
        open([closure({})]);
        await userEvent.click(await screen.findByRole('button', { name: 'closures.delete Noël' }));
        expect(closuresApi.remove).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'closures.deleteAction' }));
        await waitFor(() => expect(closuresApi.remove).toHaveBeenCalledWith(1));
    });
});
