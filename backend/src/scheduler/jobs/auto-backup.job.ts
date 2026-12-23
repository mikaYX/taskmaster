import { JobRunner } from '../job-runner.service';
import { JOB_DEFINITIONS } from '../job-definitions';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { SchedulerJob } from '../scheduler.interface';
import { BackupService } from '../../backup';
import { SettingsService } from '../../settings';
import {
  previousCronSlot,
  previousSlot,
  ScheduledSlotService,
} from '../scheduled-slot.service';

/**
 * Auto Backup Job.
 *
 * Runs a system backup based on configured schedule.
 * Since the schedule is dynamic (user configured), this job runs every minute
 * and checks if a backup became due since the last one.
 */
const DEF = JOB_DEFINITIONS['auto-backup'];

@Injectable()
export class AutoBackupJob implements SchedulerJob {
  readonly name = DEF.name;
  readonly cron = DEF.cron; // Run every minute to check schedule

  private readonly logger = new Logger(AutoBackupJob.name);

  constructor(
    private readonly backupService: BackupService,
    private readonly settings: SettingsService,
    private readonly runner: JobRunner,
    private readonly slots: ScheduledSlotService,
  ) {
    this.runner.register(DEF, () => this.execute());
  }

  @Cron(DEF.cron, { name: DEF.name })
  handleCron() {
    return this.runner.run(DEF.name, 'cron');
  }

  async execute(): Promise<void> {
    // 1. Check if enabled
    const enabled = await this.settings.getRawValue('backup.enabled');
    if (!enabled) {
      await this.slots.forget(this.name);
      return;
    }

    // 2. Get Schedule Config
    const scheduleType =
      (await this.settings.getRawValue('backup.scheduleType')) || 'daily'; // 'daily' | 'weekly' | 'custom'
    const customCron =
      (await this.settings.getRawValue('backup.cron')) || '0 3 * * *';
    const time = (await this.settings.getRawValue('backup.time')) || '00:00';
    const dayOfWeek =
      (await this.settings.getRawValue('backup.dayOfWeek')) ?? 1; // 0=Sunday, 1=Monday...

    // 3. The last time one was due, now or while the server was stopped
    const now = new Date();
    const slot =
      scheduleType === 'custom'
        ? previousCronSlot(now, customCron)
        : previousSlot(
            now,
            time,
            (day) => scheduleType !== 'weekly' || day.getDay() === dayOfWeek,
          );
    if (!slot) {
      this.logger.error(`[${this.name}] Invalid backup schedule`);
      return;
    }
    const schedule =
      scheduleType === 'custom'
        ? customCron
        : [scheduleType, time, scheduleType === 'weekly' && dayOfWeek].join();
    if (!(await this.slots.claim(this.name, schedule, slot, now))) return;

    // 4. Run Backup
    this.logger.log(
      `[${this.name}] Schedule matched (Type: ${scheduleType}, Day: ${dayOfWeek}, Time: ${time}, Cron: ${customCron}). Starting backup...`,
    );
    const start = Date.now();

    try {
      const result = await this.backupService.createSystemSnapshot(
        'FULL',
        true,
      );
      const duration = Date.now() - start;
      this.logger.log(
        `[${this.name}] Job dispatched: Job ID ${result.jobId} (${duration}ms)`,
      );
    } catch (error) {
      const duration = Date.now() - start;
      this.logger.error(`[${this.name}] Job failed after ${duration}ms`, error);
      throw error;
    }
  }
}
