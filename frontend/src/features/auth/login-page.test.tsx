import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
const { storage } = vi.hoisted(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => { storage.set(key, value); },
        removeItem: (key: string) => { storage.delete(key); },
        clear: () => { storage.clear(); },
        key: (index: number) => Array.from(storage.keys())[index] ?? null,
        get length() { return storage.size; },
    } satisfies Storage);
    return { storage };
});
import { LoginPage } from './login-page';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { authApi } from '@/api/auth';
import { ApiError } from '@/api/http';
import { toast } from 'sonner';
import * as webauthn from '@simplewebauthn/browser';

vi.mock('@/api/auth', () => ({
    authApi: {
        login: vi.fn(),
        verifyMfa: vi.fn(),
        generatePasskeyAuthenticationOptions: vi.fn(),
        verifyPasskeyAuthentication: vi.fn(),
        getSession: vi.fn().mockResolvedValue({ id: 1, role: 'USER', valid: true }),
        exchangeSsoTicket: vi.fn(),
        exchangeGuestTicket: vi.fn(),
    }
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@simplewebauthn/browser', () => ({
    startAuthentication: vi.fn(),
}));
vi.mock('@/api/settings', () => ({
    settingsApi: {
        getPublicBranding: vi.fn().mockResolvedValue({
            'app.title': 'Taskmaster',
            'auth.passkeys.enabled': 'true'
        }),
    }
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

describe('LoginPage', () => {
    let queryClient: QueryClient;

    beforeAll(() => {
        window.alert = vi.fn();
    });

    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        });
        storage.clear();
        vi.clearAllMocks();
    });

    const renderWithRouter = (initialEntries: string[] = ['/login']) =>
        render(
            <MemoryRouter initialEntries={initialEntries}>
                <QueryClientProvider client={queryClient}>
                    <LoginPage />
                </QueryClientProvider>
            </MemoryRouter>
        );

    it.each([
        ['auth.loginFailed', new ApiError(401, 'Unauthorized', { message: 'Invalid credentials' })],
        ['auth.directoryUnavailable', new ApiError(503, 'Service Unavailable', { code: 'DIRECTORY_UNAVAILABLE' })],
    ])('answers %s to a refused sign in', async (message, error) => {
        vi.mocked(authApi.login).mockRejectedValue(error);
        renderWithRouter();

        fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'sam' } });
        fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'secret' } });
        fireEvent.click(screen.getByRole('button', { name: 'auth.signIn' }));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    });

    describe('Passkey login flow', () => {
        it('handles passkey login flow successfully', async () => {
            vi.mocked(authApi.generatePasskeyAuthenticationOptions).mockResolvedValue({
                options: { challenge: 'auth-challenge' },
                sessionId: 'session123'
            });
            vi.mocked(webauthn.startAuthentication).mockResolvedValue({ id: 'key-123' } as unknown as webauthn.AuthenticationResponseJSON);
            vi.mocked(authApi.verifyPasskeyAuthentication).mockResolvedValue({
                expiresIn: 900,
            });

            renderWithRouter();

            const passkeyButton = await screen.findByRole('button', { name: 'auth.signInWithPasskey' });
            fireEvent.click(passkeyButton);

            await waitFor(() => {
                expect(authApi.generatePasskeyAuthenticationOptions).toHaveBeenCalled();
                expect(webauthn.startAuthentication).toHaveBeenCalledWith({
                    optionsJSON: { challenge: 'auth-challenge' },
                });
                expect(authApi.verifyPasskeyAuthentication).toHaveBeenCalledWith(
                    { id: 'key-123' },
                    'session123'
                );
            });
        });
    });

    describe('MFA step', () => {
        const reachMfaStep = async () => {
            vi.mocked(authApi.login).mockResolvedValue({ requiresMfa: true, mfaToken: 'pending' });
            vi.mocked(authApi.verifyMfa).mockResolvedValue({ expiresIn: 900 });
            renderWithRouter();
            fireEvent.change(screen.getByLabelText('auth.username'), { target: { value: 'alice' } });
            fireEvent.change(screen.getByLabelText('auth.password'), { target: { value: 'secret' } });
            fireEvent.click(screen.getByRole('button', { name: 'auth.signIn' }));
            return await screen.findByLabelText<HTMLInputElement>('auth.mfaCode');
        };

        it('sends the code of the authenticator app', async () => {
            const input = await reachMfaStep();
            fireEvent.change(input, { target: { value: '123456' } });
            fireEvent.click(screen.getByRole('button', { name: 'auth.verify' }));
            await waitFor(() => expect(authApi.verifyMfa).toHaveBeenCalledWith({ mfaToken: 'pending', token: '123456' }));
        });

        it('accepts a whole recovery code', async () => {
            await reachMfaStep();
            fireEvent.click(screen.getByRole('button', { name: 'auth.useRecoveryCode' }));
            const input = screen.getByLabelText<HTMLInputElement>('auth.recoveryCode');
            // A browser cuts what is typed and refuses the form on these two attributes.
            expect(input.maxLength).toBeGreaterThanOrEqual('ABC123-DEF456'.length);
            expect(input.pattern).toBe('');
            fireEvent.change(input, { target: { value: ' ABC123-DEF456 ' } });
            fireEvent.click(screen.getByRole('button', { name: 'auth.verify' }));
            await waitFor(() => expect(authApi.verifyMfa).toHaveBeenCalledWith({ mfaToken: 'pending', token: 'ABC123-DEF456' }));
        });
    });

    describe('SSO ticket exchange', () => {
        it('tells the person when the exchange fails', async () => {
            vi.mocked(authApi.exchangeSsoTicket).mockRejectedValue(new Error('401'));
            renderWithRouter(['/login?sso_ticket=test-ticket']);
            await waitFor(() => expect(toast.error).toHaveBeenCalledWith('auth.ssoFailed'));
        });

        it('should call exchangeSsoTicket when sso_ticket is in URL', async () => {
            vi.mocked(authApi.exchangeSsoTicket).mockResolvedValue({
                expiresIn: 900,
            });

            // Replace is called to navigate to /
            const replaceSpy = vi.fn();
            Object.defineProperty(window, 'location', {
                value: { ...window.location, replace: replaceSpy },
                writable: true,
            });

            renderWithRouter(['/login?sso_ticket=test-ticket']);

            await waitFor(() => {
                expect(authApi.exchangeSsoTicket).toHaveBeenCalledWith('test-ticket');
                expect(replaceSpy).toHaveBeenCalledWith('/');
            });
        });

        it('should NOT read access_token or refresh_token from URL', async () => {
            renderWithRouter(['/login?access_token=leaked&refresh_token=leaked']);

            // Give effects time to run and wrap in act to avoid warnings
            await waitFor(() => new Promise(r => setTimeout(r, 50)));

            expect(authApi.exchangeSsoTicket).not.toHaveBeenCalled();
        });
    });

    describe('TV login link (guest_ticket)', () => {
        const ticket = 'a'.repeat(64);

        it('swaps the one-time ticket for a session once, then leaves the page', async () => {
            vi.mocked(authApi.exchangeGuestTicket).mockResolvedValue({ expiresIn: 900 });
            const replaceSpy = vi.fn();
            Object.defineProperty(window, 'location', {
                value: { ...window.location, replace: replaceSpy },
                writable: true,
            });

            renderWithRouter([`/login?guest_ticket=${ticket}`]);

            await waitFor(() => {
                expect(authApi.exchangeGuestTicket).toHaveBeenCalledWith(ticket);
                expect(replaceSpy).toHaveBeenCalledWith('/');
            });
            expect(authApi.exchangeGuestTicket).toHaveBeenCalledTimes(1);
        });

        it('tells the user when the link is invalid, expired or already used', async () => {
            vi.mocked(authApi.exchangeGuestTicket).mockRejectedValue(new Error('401'));

            renderWithRouter([`/login?guest_ticket=${ticket}`]);

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('auth.guestLinkInvalid');
            });
        });

        it('does nothing without a ticket', async () => {
            renderWithRouter(['/login']);

            await waitFor(() => new Promise(r => setTimeout(r, 50)));

            expect(authApi.exchangeGuestTicket).not.toHaveBeenCalled();
        });
    });

    describe('URL credentials (AUDIT.md Finding #1 — fully removed)', () => {
        it('MUST NOT call POST /auth/login when the URL carries ?u=&p=', async () => {
            renderWithRouter(['/login?u=admin&p=hunter2']);

            // Allow effects + react-query to settle
            await waitFor(() => new Promise(r => setTimeout(r, 100)));

            expect(authApi.login).not.toHaveBeenCalled();
            expect(authApi.exchangeSsoTicket).not.toHaveBeenCalled();
        });

        it('MUST NOT pre-fill the username field from ?u=', async () => {
            renderWithRouter(['/login?u=admin&p=hunter2']);

            const input = await screen.findByLabelText(/auth\.username/i) as HTMLInputElement;
            expect(input.value).toBe('');
        });

        it('MUST NOT call POST /auth/login for the legacy ?u-/p- variants', async () => {
            renderWithRouter(['/login?u-admin&p-hunter2']);

            await waitFor(() => new Promise(r => setTimeout(r, 100)));

            expect(authApi.login).not.toHaveBeenCalled();
        });
    });
});
