import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { SchedulerService } from './scheduler.service';
import { JobsController } from './scheduler.controller';
import {
  CleanupExportsJob,
  CleanupBackupsJob,
  CleanupAuditLogsJob,
  CleanupRefreshTokensJob,
  CleanupDeliveryReceiptsJob,
  HealthCheckJob,
  AutoBackupJob,
  AutoExportJob,
  MissingTasksNotificationJob,
  ReminderNotificationJob,
  TodoReminderJob,
  TodoMaintenanceJob,
  TaskEscalationJob,
} from './jobs';
import { JobRunnerModule } from './job-runner.module';
import { ScheduledSlotService } from './scheduled-slot.service';
import { SettingsModule } from '../settings';
import { BackupModule } from '../backup';
import { AuditScheduler } from './audit.scheduler';
import { TasksModule } from '../tasks/tasks.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EmailModule } from '../email/email.module';
import { TodosModule } from '../todos/todos.module';
import { KanbanModule } from '../kanban/kanban.module';
import { DelegationsModule } from '../modules/delegations/delegations.module';

/**
 * Scheduler Module.
 *
 * Provides scheduled job execution.
 */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    SettingsModule,
    JobRunnerModule,
    BackupModule,
    TasksModule,
    NotificationsModule,
    EmailModule,
    DelegationsModule,
    TodosModule,
    KanbanModule,
  ],
  controllers: [JobsController],
  providers: [
    SchedulerService,
    ScheduledSlotService,
    CleanupExportsJob,
    CleanupBackupsJob,
    CleanupAuditLogsJob,
    CleanupRefreshTokensJob,
    CleanupDeliveryReceiptsJob,
    HealthCheckJob,
    AuditScheduler,
    AutoBackupJob,
    AutoExportJob,
    MissingTasksNotificationJob,
    ReminderNotificationJob,
    TodoReminderJob,
    TodoMaintenanceJob,
    TaskEscalationJob,
  ],
  exports: [SchedulerService],
})
export class SchedulerModule {}
