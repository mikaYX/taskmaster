import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuditSecretsCleanupService } from '../audit/audit-secrets-cleanup.service';
import {
  AuditAction,
  AuditCategory,
  AuditSeverity,
} from '../audit/audit.constants';
import { UserNotificationsService } from '../notifications/user-notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { RestoreResult } from './backup.logic';
import type { BackupJobName } from './backup.processor';

export interface BackupJobOutcome {
  name: BackupJobName;
  data: unknown;
  result?: unknown;
  /** Set when the last attempt failed. */
  error?: string;
}

/**
 * What remains of a backup job once it is over. A scheduled backup has nobody
 * watching: without this, a failure is only discovered the day a backup is needed.
 */
@Injectable()
export class BackupOutcomeService {
  private readonly logger = new Logger(BackupOutcomeService.name);

  constructor(
    private readonly audit: AuditService,
    private readonly inbox: UserNotificationsService,
    private readonly prisma: PrismaService,
    private readonly secrets: AuditSecretsCleanupService,
  ) {}

  /** Never throws: the job itself is already over. */
  async report(outcome: BackupJobOutcome): Promise<void> {
    try {
      if (outcome.name === 'create') await this.reportBackup(outcome);
      if (outcome.name === 'restore') await this.reportRestore(outcome);
    } catch (error) {
      this.logger.error(
        `Could not report the end of a ${outcome.name} job: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async reportBackup({ data, result, error }: BackupJobOutcome) {
    const { type, scheduled } = data as { type: string; scheduled?: boolean };
    await this.audit.log({
      action: error
        ? AuditAction.SYSTEM_BACKUP_FAILURE
        : AuditAction.SYSTEM_BACKUP_SUCCESS,
      category: AuditCategory.SYSTEM,
      severity: error ? AuditSeverity.CRITICAL : AuditSeverity.INFO,
      target: (result as { filename?: string } | undefined)?.filename,
      details: { type, scheduled: !!scheduled, ...(error ? { error } : {}) },
    });
    // Whoever starts a backup by hand sees its result on screen.
    if (error && scheduled) await this.alertAdministrators(error);
  }

  /**
   * Written once the data is back: the entry of the request was replaced with the rest
   * of the database. The author is only named, their account may not exist any more.
   */
  private async reportRestore({ data, result, error }: BackupJobOutcome) {
    const { filename, requestedBy } = data as {
      filename: string;
      requestedBy?: string;
    };
    if (error) return;
    const { backupVersion, backupDate, migrationsPending, filesIncomplete } =
      result as RestoreResult;
    await this.audit.log({
      action: AuditAction.SYSTEM_BACKUP_RESTORED,
      actorName: requestedBy,
      category: AuditCategory.SYSTEM,
      severity: AuditSeverity.CRITICAL,
      target: filename,
      details: {
        backupVersion,
        backupDate,
        migrationsPending,
        filesIncomplete,
      },
    });
    // The archive can hold the log of a version that did not mask them.
    void this.secrets.maskFormerEntries();
  }

  private async alertAdministrators(error: string) {
    const administrators = await this.prisma.client.user.findMany({
      where: { role: 'SUPER_ADMIN', deletedAt: null },
      select: { id: true },
    });
    for (const { id } of administrators) {
      await this.inbox.notify(
        id,
        {
          type: 'backup.failed',
          title: 'La sauvegarde planifiée a échoué',
          body: error.slice(0, 500),
          url: '/backups',
        },
        { push: true },
      );
    }
  }
}
