import { Module } from '@nestjs/common';
import { BackupService } from './backup.service';
import { BackupLogicService } from './backup.logic';
import { BackupController } from './backup.controller';
import { BackupProcessor } from './backup.processor';
import { BackupJobRunner } from './backup-job.runner';
import { SettingsModule } from '../settings';
import { EmailModule } from '../email/email.module';
import { EncryptionService } from './encryption.service';
import { ExportService } from './export.service';
import { ConfigModule } from '@nestjs/config';
import { AnalyticsModule } from '../analytics/analytics.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BackupOutcomeService } from './backup-outcome.service';
import { ReportExportService } from './report-export.service';

/**
 * Backup Module.
 *
 * Manual backup of PostgreSQL + exports.
 * Create, restore and import run in the background (BackupJobRunner).
 */
@Module({
  imports: [
    SettingsModule,
    EmailModule,
    ConfigModule,
    AnalyticsModule,
    NotificationsModule,
  ],
  controllers: [BackupController],
  providers: [
    BackupService,
    BackupLogicService,
    BackupProcessor,
    BackupJobRunner,
    BackupOutcomeService,
    EncryptionService,
    ExportService,
    ReportExportService,
  ],
  exports: [BackupService, ExportService, ReportExportService],
})
export class BackupModule {}
