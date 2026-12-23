import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
        removeItem: (key: string) => { storage.delete(key); },
    });
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} });
});
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { authApi } from '@/api/auth';
import { useAuthStore } from '@/stores';
import { AppLayout } from './app-layout';

vi.mock('@/api/auth', () => ({
    authApi: { mfaGenerate: vi.fn(), mfaEnable: vi.fn(), getSession: vi.fn(), logout: vi.fn() },
}));
vi.mock('@/components/app-sidebar', () => ({ AppSidebar: () => null }));
vi.mock('@/components/app-header', () => ({ AppHeader: () => null }));
vi.mock('@/hooks/use-public-branding', () => ({ usePublicBranding: () => ({ getSettingAsBool: () => false }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const page = 'the page';

function open(state: Partial<ReturnType<typeof useAuthStore.getState>>) {
    useAuthStore.setState({
        isAuthenticated: true,
        role: 'USER',
        userId: 1,
        mustChangePassword: false,
        mfaPolicy: 'optional',
        hasMfa: false,
        passkeysEnabled: false,
        passkeyPolicy: 'disabled',
        hasPasskey: false,
        ...state,
    });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter>
                <Routes>
                    <Route element={<AppLayout />}><Route path="/" element={<p>{page}</p>} /></Route>
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
    return { invalidate };
}

describe('AppLayout: compulsory account steps', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sessionStorage.clear();
    });

    it('shows the page when nothing is pending', () => {
        open({});
        expect(screen.getByText(page)).toBeDefined();
    });

    it('holds the page back until the password is changed, then reads everything again', async () => {
        const { invalidate } = open({ mustChangePassword: true });
        expect(screen.queryByText(page)).toBeNull();
        expect(screen.getByText('profile.changePassword.forcedTitle')).toBeDefined();

        act(() => useAuthStore.setState({ mustChangePassword: false }));
        expect(screen.getByText(page)).toBeDefined();
        await waitFor(() => expect(invalidate).toHaveBeenCalledWith());
    });

    it('asks to set MFA up, and keeps the recovery codes on screen until they are read', async () => {
        vi.mocked(authApi.mfaGenerate).mockResolvedValue({ secret: 'S', uri: 'otpauth://', qrCodeUrl: 'data:,' });
        vi.mocked(authApi.mfaEnable).mockResolvedValue({ message: '', recoveryCodes: ['ABC123-DEF456'] });
        open({ mfaPolicy: 'required' });
        expect(screen.queryByText(page)).toBeNull();
        expect(screen.getByText('mfaSetup.forcedDescription')).toBeDefined();

        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        fireEvent.click(screen.getByText('mfaSetup.authenticatorApp'));
        fireEvent.change(await screen.findByLabelText('mfaSetup.enterCode'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: 'mfaSetup.enable' }));
        expect(await screen.findByText('ABC123-DEF456')).toBeDefined();

        // The session is read again in the background and now says MFA is on.
        act(() => useAuthStore.setState({ hasMfa: true }));
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(screen.getByText('ABC123-DEF456')).toBeDefined();

        fireEvent.click(screen.getByRole('button', { name: 'mfaSetup.done' }));
        expect(await screen.findByText(page)).toBeDefined();
    });

    it('does not ask an account that already has MFA', () => {
        open({ mfaPolicy: 'required', hasMfa: true });
        expect(screen.getByText(page)).toBeDefined();
    });

    it('asks for a required passkey even when the optional prompt was dismissed before', () => {
        sessionStorage.setItem('passkey_setup_dismissed', 'true');
        open({ passkeysEnabled: true, passkeyPolicy: 'required' });
        expect(screen.queryByText(page)).toBeNull();
        expect(screen.getByRole('dialog')).toBeDefined();
    });
});

describe('AppLayout: account without a site', () => {
    const site = { siteId: 1, siteName: 'Main', siteCode: 'MAIN', isDefault: true };

    it.each(['USER', 'MANAGER'] as const)('tells a %s why no task is shown, and keeps the page', (role) => {
        open({ role, sites: [] });
        expect(screen.getByText('sites.none.title')).toBeDefined();
        expect(screen.getByText(page)).toBeDefined();
    });

    it('says nothing to an account with a site, nor to a super administrator', () => {
        open({ role: 'USER', sites: [site] });
        open({ role: 'SUPER_ADMIN', sites: [] });
        expect(screen.queryByText('sites.none.title')).toBeNull();
    });
});
