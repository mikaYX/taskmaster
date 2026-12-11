import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { BackupJobRunner } from './backup-job.runner';
import { BackupLogicService, type BackupSourceType } from './backup.logic';

@Injectable()
export class BackupService implements OnModuleInit {
  private readonly logger = new Logger(BackupService.name);

  constructor(
    private readonly jobs: BackupJobRunner,
    private readonly backupLogic: BackupLogicService,
  ) {}

  async onModuleInit() {
    if (
      !this.backupLogic.isEncryptionKeyPresent() ||
      this.backupLogic.isEncryptionKeyDefault()
    ) {
      throw new InternalServerErrorException(
        'CRITICAL SECURITY ERROR: BACKUP_ENCRYPTION_KEY is missing or set to a default insecure value. ' +
          'A secure, unique key MUST be defined to sign backups.',
      );
    }
  }

  /**
   * Dispatch Backup Job (Async)
   */
  async createSystemSnapshot(
    type: 'DB' | 'FULL' = 'FULL',
  ): Promise<{ jobId: string; status: string }> {
    const jobId = await this.jobs.add('create', { type });
    return { jobId, status: 'queued' };
  }

  /**
   * Dispatch Restore Job (Async)
   */
  async restoreSystemSnapshot(
    filename: string,
    options: { decryptionKey?: string; force?: boolean } = {},
    source: BackupSourceType = 'backup_name',
  ): Promise<{ jobId: string; status: string }> {
    const jobId = await this.jobs.add('restore', {
      filename,
      options,
      source,
    });
    return { jobId, status: 'queued' };
  }

  /**
   * Dispatch Export Job (Async)
   */
  async exportData(
    format: 'json' | 'csv',
    encrypt: boolean = false,
  ): Promise<{ jobId: string; status: string }> {
    const jobId = await this.jobs.add('export', { format, encrypt });
    return { jobId, status: 'queued' };
  }

  /**
   * Dispatch Import Job (Async)
   */
  async importBackup(
    tempPath: string,
    originalName: string,
  ): Promise<{ jobId: string; status: string }> {
    const jobId = await this.jobs.add('import', {
      tempPath,
      originalName,
    });
    return { jobId, status: 'queued' };
  }

  /**
   * Get Job Status
   */
  async getJobStatus(jobId: string) {
    const job = await this.jobs.get(jobId);
    if (!job) {
      throw new NotFoundException(`Job ${jobId} not found`);
    }
    return job;
  }

  // Proxy other methods to logic service (Synchronous / Read-only)

  async listBackups() {
    return this.backupLogic.listBackups();
  }

  async cleanupExpired() {
    return this.backupLogic.cleanupExpired();
  }

  async getBackupPath(filename: string) {
    return await this.backupLogic.getBackupPath(filename);
  }

  async deleteBackup(filename: string) {
    return await this.backupLogic.deleteBackup(filename);
  }

  async validateBackup(
    filename: string,
    source: BackupSourceType = 'backup_name',
  ) {
    return this.backupLogic.validateBackup(filename, source);
  }

  isEncryptionKeyPresent(): boolean {
    return this.backupLogic.isEncryptionKeyPresent();
  }

  /** Folder the archives are actually written to. */
  getStoragePath(): Promise<string> {
    return this.backupLogic.resolveStoragePath();
  }

  isEncryptionKeyDefault(): boolean {
    return this.backupLogic.isEncryptionKeyDefault();
  }
}
