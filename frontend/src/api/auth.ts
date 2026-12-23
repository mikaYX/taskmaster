import { http } from './http';
import type {
    AuthenticationResponseJSON,
    PublicKeyCredentialCreationOptionsJSON,
    PublicKeyCredentialRequestOptionsJSON,
    RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import type {
    LoginDto,
    LoginResponse,
    AuthSessionResponse,
    Session,
    ChangePasswordDto,
    VerifyMfaLoginDto,
    MfaSetupResponse,
    MfaEnableResponse,
    Passkey,
} from './types';

/**
 * Auth API module.
 */
export const authApi = {
    /**
     * Login with username and password.
     */
    login: (dto: LoginDto) =>
        http.post<LoginResponse>('/auth/login', dto),

    /**
     * Verify MFA and complete login.
     */
    verifyMfa: (dto: VerifyMfaLoginDto) =>
        http.post<AuthSessionResponse>('/auth/mfa/verify', dto),

    mfaGenerate: () =>
        http.post<MfaSetupResponse>('/auth/mfa/generate'),

    mfaEnable: (token: string) =>
        http.post<MfaEnableResponse>('/auth/mfa/enable', { token }),

    /** `confirmation`: the account password, a code of the authenticator app or a recovery code. */
    mfaDisable: (confirmation: string) =>
        http.post<{ message: string }>('/auth/mfa/disable', { confirmation }),

    /**
     * Get current session.
     */
    getSession: () =>
        http.get<Session>('/auth/session'),

    /**
     * Refresh tokens.
     */
    refresh: () =>
        http.post<AuthSessionResponse>('/auth/refresh'),

    /**
     * Change password.
     */
    changePassword: (dto: ChangePasswordDto) =>
        http.post<{ ok: boolean }>('/auth/password', dto),

    /**
     * Logout (revokes all refresh tokens).
     */
    logout: () =>
        http.post<{ ok: boolean }>('/auth/logout'),

    // Passkeys
    listPasskeys: () =>
        http.get<Passkey[]>('/auth/passkeys'),
    deletePasskey: (id: string) =>
        http.delete<{ success: boolean }>(`/auth/passkeys/${id}`),
    generatePasskeyRegistrationOptions: () =>
        http.get<PublicKeyCredentialCreationOptionsJSON>('/auth/passkeys/register/options'),
    verifyPasskeyRegistration: (payload: { response: RegistrationResponseJSON, name?: string }) =>
        http.post<{ verified: boolean }>('/auth/passkeys/register/verify', payload),
    generatePasskeyAuthenticationOptions: () =>
        http.get<{ options: PublicKeyCredentialRequestOptionsJSON, sessionId: string }>('/auth/passkeys/login/options'),
    verifyPasskeyAuthentication: (response: AuthenticationResponseJSON, sessionId: string) =>
        http.post<AuthSessionResponse>('/auth/passkeys/login/verify', { response, sessionId }),

    exchangeSsoTicket: (ssoTicket: string) =>
        http.post<AuthSessionResponse>('/auth/external/exchange', { ssoTicket }),

    /** One-time TV login link -> long session for that screen. */
    exchangeGuestTicket: (ticket: string) =>
        http.post<AuthSessionResponse>('/auth/guest/exchange', { ticket }),
};
