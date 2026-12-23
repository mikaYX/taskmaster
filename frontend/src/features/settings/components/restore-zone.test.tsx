import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RestoreZone } from './restore-zone';
import { backupApi, waitForBackupJob } from '@/api/backup';
import { ApiError } from '@/api/http';
import { toast } from 'sonner';

vi.mock('@/api/backup', () => ({
    backupApi: { validate: vi.fn(), validateExternal: vi.fn(), restore: vi.fn() },
    waitForBackupJob: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
    Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}));
vi.mock('@/lib/i18n', () => ({ default: { t: (key: string) => key, language: 'en' } }));

const backup = { filename: 'snapshot_FULL.tar.gz.enc', size: 10, createdAt: '2026-01-01T00:00:00Z' };

async function confirmRestore() {
    render(<RestoreZone selectedBackup={backup} onSelectBackup={vi.fn()} backups={[backup]} onRefreshBackups={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'restoreZone.restoreButton' }));
    fireEvent.change(screen.getByPlaceholderText('RESTORE'), { target: { value: 'RESTORE' } });
    fireEvent.click(screen.getByRole('button', { name: 'restoreZone.confirmButton' }));
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(backupApi.validate).mockResolvedValue({ isValid: true, needsDecryptionKey: false });
    vi.mocked(backupApi.restore).mockResolvedValue({ jobId: '7', status: 'queued' });
});
afterEach(cleanup);

describe('restore outcome', () => {
    it('does not announce success while the job is still running', async () => {
        vi.mocked(waitForBackupJob).mockReturnValue(new Promise(() => {}));
        await confirmRestore();
        await screen.findByRole('status');
        expect(waitForBackupJob).toHaveBeenCalledWith('7');
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('shows the failure of the job', async () => {
        vi.mocked(waitForBackupJob).mockRejectedValue(new Error('Invalid key'));
        await confirmRestore();
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Invalid key'));
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('says that the migrations are still to be applied', async () => {
        vi.mocked(waitForBackupJob).mockResolvedValue({ migrationsPending: true });
        await confirmRestore();
        await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
            'restoreZone.toasts.migrationsPending', { duration: Infinity },
        ));
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('says that some files are still to be put back', async () => {
        vi.mocked(waitForBackupJob).mockResolvedValue({ migrationsPending: true, filesIncomplete: true });
        await confirmRestore();
        await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
            'restoreZone.toasts.filesIncomplete', { duration: Infinity },
        ));
        expect(toast.warning).toHaveBeenCalledWith('restoreZone.toasts.migrationsPending', { duration: Infinity });
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('takes a session replaced with the accounts for a success', async () => {
        vi.mocked(waitForBackupJob).mockRejectedValue(new ApiError(401, 'Unauthorized'));
        await confirmRestore();
        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('restoreZone.toasts.restored'));
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('does not hide a restore that was refused', async () => {
        vi.mocked(backupApi.restore).mockRejectedValue(new ApiError(403, 'Forbidden'));
        await confirmRestore();
        await waitFor(() => expect(toast.error).toHaveBeenCalled());
        expect(toast.success).not.toHaveBeenCalled();
    });
});
