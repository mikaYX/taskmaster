import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiKeys } from '@/api/api-keys';
import type { ApiKey } from '@/api/types';
import { ApiKeysSettingsPage } from './api-keys-settings-page';

const sites = vi.hoisted(() => ({ data: [] as { id: number; name: string }[] }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    initReactI18next: { type: '3rdParty', init: () => undefined },
}));
vi.mock('@/hooks/use-sites', () => ({ useSites: () => ({ data: sites.data }) }));
vi.mock('@/api/api-keys', () => ({ apiKeys: { getAll: vi.fn(), create: vi.fn(), revoke: vi.fn(), rotate: vi.fn() } }));

const key = (over: Partial<ApiKey>): ApiKey => ({
    id: 1,
    name: 'Script',
    description: null,
    keyPrefix: 'sk_12345',
    scopes: ['task:read'],
    siteIds: [],
    lastUsedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    expiresAt: null,
    revokedAt: null,
    ...over,
});

const openDialog = async (name: string) => {
    render(<ApiKeysSettingsPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'apiKeys.generate' }));
    await userEvent.type(screen.getByLabelText('apiKeys.name'), name);
    return screen.getByRole('button', { name: 'apiKeys.generateKey' }) as HTMLButtonElement;
};

describe('ApiKeysSettingsPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sites.data = [{ id: 1, name: 'Paris' }, { id: 2, name: 'Lyon' }];
        vi.mocked(apiKeys.getAll).mockResolvedValue([]);
        vi.mocked(apiKeys.create).mockResolvedValue({ apiKey: 'sk_new', id: 9, prefix: 'sk_new' });
    });

    it('asks for the sites of a new key before creating it', async () => {
        const generate = await openDialog('Export');
        expect(generate.disabled).toBe(true);
        await userEvent.click(screen.getByRole('checkbox', { name: 'Lyon' }));
        await userEvent.click(generate);
        expect(apiKeys.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Export', siteIds: [2] }));
    });

    it('selects the only site of an installation', async () => {
        sites.data = [{ id: 1, name: 'Paris' }];
        await userEvent.click(await openDialog('Export'));
        expect(apiKeys.create).toHaveBeenCalledWith(expect.objectContaining({ siteIds: [1] }));
    });

    it('shows where each key may act', async () => {
        vi.mocked(apiKeys.getAll).mockResolvedValue([
            key({ id: 1, name: 'Older' }),
            key({ id: 2, name: 'Limited', siteIds: [2, 1] }),
            key({ id: 3, name: 'Gone', siteIds: [8] }),
        ]);
        render(<ApiKeysSettingsPage />);
        expect(await screen.findByText('apiKeys.allSites')).toBeDefined();
        expect(screen.getByText('Lyon, Paris')).toBeDefined();
        expect(screen.getByText('apiKeys.closedSite')).toBeDefined();
    });
});
