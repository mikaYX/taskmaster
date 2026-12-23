import { ApiError } from '@/api/http';
import { assertPasskeyOrigin } from '@/lib/passkeys';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { authApi } from '@/api';
import { useAuthStore, useSiteStore } from '@/stores';
import { retryWhileUnavailable } from '@/lib/query-retry';
import type { LoginDto, Session, UserRole, UserSite, VerifyMfaLoginDto, GuestViewName } from '@/api/types';

/**
 * Query keys for auth.
 */
export const authKeys = {
    session: ['auth', 'session'] as const,
};

/**
 * Hook to fetch current session.
 *
 * Automatically updates auth store on success/failure.
 *
 * @param enabled - Whether to automatically fetch the session (default: true)
 */
function normalizeSession(session: Session): { id: number; role: UserRole; groups: number[], permissions: string[], sites: UserSite[], passkeysEnabled: boolean, passkeyPolicy: 'disabled' | 'optional' | 'required', hasPasskey: boolean, mustChangePassword: boolean, guestView: GuestViewName | null, mfaPolicy: 'optional' | 'required', hasMfa: boolean } | null {
    if (!session || !session.valid) return null;

    const userSource = session.user || session;
    const id = userSource.id ?? session.id;
    const role = userSource.role ?? session.role;

    if (id === undefined || !role) {
        console.error('Session valid but missing required fields (id/role). Force logout.');
        return null;
    }

    let groups: number[] = [];
    if (session.user?.groupIds && Array.isArray(session.user.groupIds)) {
        groups = session.user.groupIds;
    } else if (session.groupIds && Array.isArray(session.groupIds)) {
        groups = session.groupIds;
    } else if (Array.isArray(session.groups) && session.groups.length > 0 && session.groups.every((g) => typeof g === 'number')) {
        groups = session.groups;
    } else if (session.user?.groups && Array.isArray(session.user.groups)) {
        groups = session.user.groups.filter((g) => typeof g === 'number');
    } else if (Array.isArray(session.groups)) {
        groups = session.groups.filter((g) => typeof g === 'number');
    }

    let permissions: string[] = [];
    if (session.user?.permissions && Array.isArray(session.user.permissions)) {
        permissions = session.user.permissions;
    } else if (session.permissions && Array.isArray(session.permissions)) {
        permissions = session.permissions;
    }

    let sites: UserSite[] = [];
    const rawSites = session.user?.sites || session.sites;
    if (Array.isArray(rawSites)) {
        sites = rawSites.map((s) => ({
            siteId: s.siteId,
            siteName: s.siteName,
            siteCode: s.siteCode,
            isDefault: s.isDefault ?? false,
        }));
    }

    const passkeysEnabled = userSource.passkeysEnabled ?? false;
    const passkeyPolicy = userSource.passkeyPolicy ?? 'disabled';
    const hasPasskey = userSource.hasPasskey ?? false;
    const mustChangePassword = userSource.mustChangePassword ?? session.mustChangePassword ?? false;

    const guestView = role === 'GUEST' ? (userSource.guestView ?? session.guestView ?? 'DASHBOARD') : null;

    const mfaPolicy = userSource.mfaPolicy ?? 'optional';
    const hasMfa = userSource.hasMfa ?? false;

    return { id, role, groups, permissions, sites, passkeysEnabled, passkeyPolicy, hasPasskey, mustChangePassword, guestView, mfaPolicy, hasMfa };
}

/** Puts the session in the auth store; false when the server returned none. */
function storeSession(session: Session): boolean {
    const normalized = normalizeSession(session);
    if (!normalized) return false;
    // Before anything is read with it: a site that is no longer ours would refuse every request.
    useSiteStore.getState().keepOnly(normalized.sites);
    useAuthStore.getState().setSession(normalized.id, normalized.role, normalized.groups, normalized.permissions, normalized.sites, normalized.passkeysEnabled, normalized.passkeyPolicy, normalized.hasPasskey, normalized.mustChangePassword, normalized.guestView, normalized.mfaPolicy, normalized.hasMfa);
    return true;
}

/**
 * Hook to fetch current session.
 *
 * Automatically updates auth store on success/failure.
 *
 * @param enabled - Whether to automatically fetch the session (default: true)
 */
export function useSession(enabled: boolean = true) {
    const clearSession = useAuthStore((state) => state.clearSession);
    const setLoading = useAuthStore((state) => state.setLoading);

    return useQuery({
        queryKey: authKeys.session,
        queryFn: async () => {
            if (!useAuthStore.getState().isAuthenticated) setLoading(true);
            try {
                const session = await authApi.getSession();
                if (!storeSession(session)) clearSession();
                return session;
            } catch (error) {
                if (!useAuthStore.getState().isAuthenticated || (error instanceof ApiError && [401, 403].includes(error.status))) clearSession();
                throw error;
            }
        },
        enabled,
        retry: false,
        refetchInterval: retryWhileUnavailable,
        refetchOnWindowFocus: 'always',
        staleTime: 5 * 60 * 1000, // 5 minutes
    });
}

/**
 * Hook for login mutation.
 */
export function useLogin() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (dto: LoginDto) => authApi.login(dto),
        onSuccess: async (data) => {
            if ('requiresMfa' in data && data.requiresMfa) {
                return; // Let the component handle MFA flow
            }

            // Refetch session after login
            storeSession(await authApi.getSession());

            queryClient.invalidateQueries({ queryKey: authKeys.session });
        },
    });
}

/**
 * Hook for verifying MFA and completing login.
 */
export function useVerifyMfaLogin() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: (dto: VerifyMfaLoginDto) => authApi.verifyMfa(dto),
        onSuccess: async () => {
            storeSession(await authApi.getSession());

            queryClient.invalidateQueries({ queryKey: authKeys.session });
        },
    });
}

/**
 * Hook for Passkey login.
 */
export function usePasskeyLogin() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async () => {
            const { startAuthentication } = await import('@simplewebauthn/browser');
            const { options, sessionId } = await authApi.generatePasskeyAuthenticationOptions();
            assertPasskeyOrigin(options.rpId);
            const attResp = await startAuthentication({ optionsJSON: options });
            return authApi.verifyPasskeyAuthentication(attResp, sessionId);
        },
        onSuccess: async () => {
            storeSession(await authApi.getSession());

            queryClient.invalidateQueries({ queryKey: authKeys.session });
        },
    });
}

/**
 * Hook for logout mutation.
 */
export function useLogout() {
    const queryClient = useQueryClient();
    const clearSession = useAuthStore((state) => state.clearSession);

    return useMutation({
        mutationFn: () => authApi.logout(),
        // Clear session even on error
        onSettled: () => {
            clearSession();
            useSiteStore.getState().setCurrentSiteId(null);
            queryClient.clear();
        },
    });
}
