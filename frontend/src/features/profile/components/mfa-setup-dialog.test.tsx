import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { authApi } from '@/api/auth';
import { ApiError } from '@/api/http';
import { MfaSetupDialog } from './mfa-setup-dialog';

vi.mock('@/api/auth', () => ({ authApi: { mfaDisable: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe('MfaSetupDialog: switching MFA off', () => {
    const onOpenChange = vi.fn();
    const open = (isEnforced = false) => render(
        <QueryClientProvider client={new QueryClient()}>
            <MfaSetupDialog open onOpenChange={onOpenChange} isEnforced={isEnforced} hasExistingMfa />
        </QueryClientProvider>,
    );
    const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'mfaSetup.disable' });

    beforeEach(() => vi.clearAllMocks());

    it('asks for the password or a code and sends it', async () => {
        vi.mocked(authApi.mfaDisable).mockResolvedValue({ message: '' });
        open();
        expect(button().disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('mfaSetup.confirmation'), { target: { value: 'My-Password-1!' } });
        fireEvent.click(button());
        await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
        expect(authApi.mfaDisable).toHaveBeenCalledWith('My-Password-1!');
    });

    it('says when the confirmation is wrong and stays open', async () => {
        vi.mocked(authApi.mfaDisable).mockRejectedValue(new ApiError(400, 'Bad Request', {}));
        open();
        fireEvent.change(screen.getByLabelText('mfaSetup.confirmation'), { target: { value: 'guess' } });
        fireEvent.click(button());
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('mfaSetup.toasts.wrongConfirmation'));
        expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('offers no way to switch it off where it is required', () => {
        open(true);
        expect(screen.queryByRole('button', { name: 'mfaSetup.disable' })).toBeNull();
        expect(screen.getByText('mfaSetup.enforcedNote')).toBeDefined();
    });
});
