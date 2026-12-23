import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLogout, useSession } from './use-auth';
import { useSetupStatus } from './use-setup-status';
import { useSiteStore } from '@/stores/site-store';
import { setupApi } from '@/api/setup';
import { useAuthStore } from '@/stores/auth-store';
import { authApi } from '@/api/auth';
import { ApiError } from '@/api/http';

vi.mock('@/api/auth', () => ({ authApi: { getSession: vi.fn(), logout: vi.fn() } }));
vi.mock('@/api/setup', () => ({ setupApi: { getStatus: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function setup() { return inClient(() => useSession()); }
function inClient<T>(hook: () => T) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return renderHook(hook, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

beforeEach(() => {
    vi.resetAllMocks();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setSession(1, 'USER', [], []);
});

describe('password renewal session refresh', () => {
    it('reads the renewal flag from a flat response with a nested legacy user', async () => {
        vi.mocked(authApi.getSession).mockResolvedValue({ valid: true, mustChangePassword: true, user: { id: 1, username: 'operator', fullname: null, role: 'USER', permissions: [], passkeysEnabled: false, passkeyPolicy: 'disabled', hasPasskey: false } });
        const hook = setup();
        await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
        expect(useAuthStore.getState().mustChangePassword).toBe(true);
        expect(useAuthStore.getState().isLoading).toBe(false);
    });
    it('keeps the existing session during a transient background failure', async () => {
        vi.mocked(authApi.getSession).mockRejectedValue(new ApiError(503, 'Unavailable'));
        const hook = setup();
        await waitFor(() => expect(hook.result.current.isError).toBe(true));
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().isLoading).toBe(false);
    });
    it('clears the session when authentication has expired', async () => {
        vi.mocked(authApi.getSession).mockRejectedValue(new ApiError(401, 'Unauthorized'));
        const hook = setup();
        await waitFor(() => expect(hook.result.current.isError).toBe(true));
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });
});

const session = (siteIds: number[]) => ({
    valid: true, id: 1, role: 'MANAGER' as const, permissions: [],
    sites: siteIds.map(siteId => ({ siteId, siteName: `S${siteId}`, siteCode: `S${siteId}`, isDefault: false })),
});

describe('remembered site', () => {
    it('is forgotten when the account can no longer open it', async () => {
        useSiteStore.setState({ currentSiteId: 7 });
        vi.mocked(authApi.getSession).mockResolvedValue(session([1, 2]) as never);
        const hook = setup();
        await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
        expect(useSiteStore.getState().currentSiteId).toBeNull();
    });
    it('is kept otherwise', async () => {
        useSiteStore.setState({ currentSiteId: 2 });
        vi.mocked(authApi.getSession).mockResolvedValue(session([1, 2]) as never);
        const hook = setup();
        await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
        expect(useSiteStore.getState().currentSiteId).toBe(2);
    });
    it('does not go to the next account', async () => {
        useSiteStore.setState({ currentSiteId: 2 });
        vi.mocked(authApi.logout).mockResolvedValue(undefined as never);
        const { result } = inClient(() => useLogout());
        await act(async () => { await result.current.mutateAsync(); });
        expect(useSiteStore.getState().currentSiteId).toBeNull();
    });
});

describe('server unavailable when the page opens', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    it('asks for the session again until it answers', async () => {
        useAuthStore.setState({ isLoading: true });
        vi.mocked(authApi.getSession).mockRejectedValueOnce(new ApiError(503, 'Unavailable')).mockResolvedValue(session([1]) as never);
        setup();
        await wait(100);
        expect(useAuthStore.getState().isLoading).toBe(true);
        await wait(6_000);
        expect(useAuthStore.getState().isLoading).toBe(false);
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        await wait(30_000);
        expect(authApi.getSession).toHaveBeenCalledTimes(2);
    });
    it('does not insist when the session is refused', async () => {
        vi.mocked(authApi.getSession).mockRejectedValue(new ApiError(401, 'Unauthorized'));
        setup();
        await wait(30_000);
        expect(authApi.getSession).toHaveBeenCalledTimes(1);
    });
    it('asks for the installation status again until it answers', async () => {
        vi.mocked(setupApi.getStatus).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ needsSetup: false } as never);
        const { result } = inClient(() => useSetupStatus());
        await wait(6_000);
        expect(result.current.data).toEqual({ needsSetup: false });
        await wait(30_000);
        expect(setupApi.getStatus).toHaveBeenCalledTimes(2);
    });
});
