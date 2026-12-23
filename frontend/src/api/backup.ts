import { ApiError, http } from './http';

export interface BackupFile {
    filename: string;
    size: number;
    createdAt: string;
}

export type BackupManifest = Record<string, unknown>;

export interface BackupJobResult {
    filename?: string;
    /** Restore only: the data is back, but the database is not at the version of the application. */
    migrationsPending?: boolean;
    filesIncomplete?: boolean;
}

export const backupApi = {
    /**
     * List available backups.
     */
    list: () =>
        http.get<BackupFile[]>('/backup/list'),

    /**
     * Get backup module status (encryption, time).
     */
    getStatus: () =>
        http.get<{ storagePath: string; exportPath: string; encryptionKeyPresent: boolean; encryptionKeyIsDefault: boolean; serverTime: string; timezone: string; nextRunAt: string | null }>('/backup/status'),

    /**
     * Get download URL for a backup.
     */
    getDownloadUrl: (filename: string) =>
        `/api/backup/download/${encodeURIComponent(filename)}`,

    /**
     * Download a backup file (authenticated).
     */
    download: async (filename: string) => {
        const response = await http.get<Blob>(`/backup/download/${encodeURIComponent(filename)}`, {
            responseType: 'blob',
        });
        // Axios/Http client returns data directly if interceptor extracts it, 
        // but for blob responseType we might get the blob.
        // Let's assume http.get returns the data.
        return response;
    },

    /**
     * Import a backup file (save to history).
     */
    import: (file: File) => {
        const formData = new FormData();
        formData.append('file', file);
        return http.post<{ jobId: string; status: string }>('/backup/import', formData);
    },

    /**
     * Validate a server-side backup (pre-flight).
     */
    validate: (filename: string) =>
        http.get<{
            isValid: boolean;
            needsDecryptionKey: boolean;
            manifest?: BackupManifest;
            error?: string;
            details?: string;
        }>(`/backup/validate/${encodeURIComponent(filename)}`),

    /**
     * Validate an external backup file (pre-flight check).
     * Uploads the file to a temp location and returns validation result + temp filename.
     */
    validateExternal: (file: File) => {
        const formData = new FormData();
        formData.append('file', file);
        return http.post<{
            isValid: boolean;
            needsDecryptionKey: boolean;
            manifest?: BackupManifest;
            error?: string;
            details?: string;
            tempFilename: string;
        }>('/backup/validate-ext', formData);
    },

    /**
     * Restore from a backup file (upload) or server filename.
     */
    restore: (
        fileOrFilename: File | string,
        decryptionKey?: string,
        force?: boolean,
        source: 'backup' | 'temp' = 'backup',
    ) => {
        if (fileOrFilename instanceof File) {
            const formData = new FormData();
            formData.append('file', fileOrFilename);
            if (decryptionKey) formData.append('decryptionKey', decryptionKey);
            if (force) formData.append('force', 'true');
            return http.post<{ jobId: string; status: string }>('/backup/restore', formData);
        } else {
            // Restore from server-stored backup or validated temp upload
            return http.post<{ jobId: string; status: string }>('/backup/restore', {
                ...(source === 'temp'
                    ? { tempFilename: fileOrFilename }
                    : { filename: fileOrFilename }),
                decryptionKey,
                force: force ? 'true' : 'false'
            });
        }
    },

    /**
     * Trigger a system snapshot (Full or DB).
     */
    createSystem: (type: 'DB' | 'FULL' = 'FULL') =>
        http.post<{ jobId: string; status: string }>('/backup/system', { type }),

    getJobStatus: (jobId: string) => http.get<{
        jobId: string; state: string; error?: string; result?: BackupJobResult;
    }>(`/backup/status/${encodeURIComponent(jobId)}`),

    /**
     * Trigger a business data export.
     */
    exportData: (format: 'json' | 'csv') =>
        http.post<{ filename: string; path: string }>('/backup/export', { format }),

    /**
     * Delete a backup
     */
    delete: (filename: string) =>
        http.delete(`/backup/${encodeURIComponent(filename)}`),

    // Deprecated alias for legacy calls if any
    create: () => http.post<{ jobId: string; status: string }>('/backup/system', { type: 'FULL' }),
};

const JOB_POLL_MS = 2000;
/** About five minutes of consecutive unanswered polls. */
const JOB_POLL_MAX_FAILURES = 150;

/**
 * Waits for a background backup job, and throws its error if it failed.
 * A restore replaces the database under the server's feet, so a poll that is
 * not answered is retried. A lost session or an unknown job is final.
 */
export async function waitForBackupJob(jobId: string): Promise<BackupJobResult | undefined> {
    let failures = 0;
    for (;;) {
        let job: Awaited<ReturnType<typeof backupApi.getJobStatus>> | undefined;
        try {
            job = await backupApi.getJobStatus(jobId);
            failures = 0;
        } catch (error) {
            const final = error instanceof ApiError && [401, 403, 404].includes(error.status);
            if (final || ++failures >= JOB_POLL_MAX_FAILURES) throw error;
        }
        if (job?.state === 'completed') return job.result;
        if (job?.state === 'failed') throw new Error(job.error || 'Backup job failed');
        await new Promise((resolve) => setTimeout(resolve, JOB_POLL_MS));
    }
}
