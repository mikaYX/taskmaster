import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FormProvider, useForm } from 'react-hook-form';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StepAssignment } from './step-assignment';

const current = vi.hoisted(() => ({ siteId: null as number | null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/stores/site-store', () => ({ useSiteStore: (select: (s: { currentSiteId: number | null }) => unknown) => select({ currentSiteId: current.siteId }) }));
vi.mock('@/stores/auth-store', () => ({ useAuthStore: (select: (s: { sites: { siteId: number; isDefault: boolean }[] }) => unknown) => select({ sites: [{ siteId: 1, isDefault: true }] }) }));
vi.mock('@/api/users', () => ({
    usersApi: {
        getAll: vi.fn().mockResolvedValue([
            { id: 1, username: 'ana', fullname: 'Ana', role: 'USER', sites: [{ siteId: 1 }] },
            { id: 2, username: 'bea', fullname: 'Bea', role: 'USER', sites: [{ siteId: 2 }] },
        ]),
    },
}));
vi.mock('@/api/groups', () => ({
    groupsApi: { getAll: vi.fn().mockResolvedValue([{ id: 5, name: 'Day', siteId: 1 }, { id: 6, name: 'Night', siteId: 2 }]) },
}));

function Step({ siteId }: { siteId?: number }) {
    const methods = useForm({ defaultValues: { userIds: [], groupIds: [] } });
    return (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <FormProvider {...methods}>
                <StepAssignment siteId={siteId} />
            </FormProvider>
        </QueryClientProvider>
    );
}

describe('StepAssignment', () => {
    beforeEach(() => {
        current.siteId = null;
    });

    it('offers the people and teams of the site the task will be created on', async () => {
        render(<Step />);
        expect(await screen.findByText('Ana')).toBeDefined();
        expect(screen.queryByText('Bea')).toBeNull();
        await userEvent.click(screen.getByRole('tab', { name: /groupsTab/ }));
        expect(await screen.findByText('Day')).toBeDefined();
        expect(screen.queryByText('Night')).toBeNull();
    });

    it('follows the site picked in the header', async () => {
        current.siteId = 2;
        render(<Step />);
        expect(await screen.findByText('Bea')).toBeDefined();
        expect(screen.queryByText('Ana')).toBeNull();
    });

    it('follows the site of the task being edited', async () => {
        current.siteId = 1;
        render(<Step siteId={2} />);
        expect(await screen.findByText('Bea')).toBeDefined();
    });
});
