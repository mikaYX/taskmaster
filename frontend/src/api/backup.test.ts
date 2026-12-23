import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitForBackupJob } from './backup';
import { ApiError, http } from './http';

describe('waitForBackupJob', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('rides out an unanswered poll and resolves on completion', async () => {
        const get = vi.spyOn(http, 'get')
            .mockResolvedValueOnce({ jobId: '1', state: 'active' })
            .mockRejectedValueOnce(new ApiError(500, 'Internal Server Error'))
            .mockResolvedValue({ jobId: '1', state: 'completed' });
        const done = waitForBackupJob('1');
        await vi.advanceTimersByTimeAsync(4000);
        await expect(done).resolves.toBeUndefined();
        expect(get).toHaveBeenCalledTimes(3);
    });

    it('returns what the job produced', async () => {
        vi.spyOn(http, 'get').mockResolvedValue({
            jobId: '1', state: 'completed', result: { migrationsPending: true },
        });
        await expect(waitForBackupJob('1')).resolves.toEqual({ migrationsPending: true });
    });

    it('throws the error of a failed job', async () => {
        vi.spyOn(http, 'get').mockResolvedValue({ jobId: '1', state: 'failed', error: 'Invalid key' });
        await expect(waitForBackupJob('1')).rejects.toThrow('Invalid key');
    });

    it('gives up on an unknown job', async () => {
        vi.spyOn(http, 'get').mockRejectedValue(new ApiError(404, 'Not Found'));
        await expect(waitForBackupJob('1')).rejects.toThrow('404');
    });
});
