import { resolveEmailRecipients } from '../../notifications/email-recipients';
import { JobRunner } from '../job-runner.service';
import { JOB_DEFINITIONS } from '../job-definitions';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { SchedulerJob } from '../scheduler.interface';
import { ReportExportService } from '../../backup/report-export.service';
import { SettingsService } from '../../settings';
import { AuditService } from '../../audit/audit.service';
import { EmailService } from '../../email/email.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  previousCronSlot,
  previousSlot,
  ScheduledSlotService,
} from '../scheduled-slot.service';
import {
  AuditAction,
  AuditCategory,
  AuditSeverity,
} from '../../audit/audit.constants';

/**
 * Auto Export Job.
 *
 * Runs a business data export based on configured schedule.
 * Since the schedule is dynamic (user configured), this job runs every minute
 * and checks if an export became due since the last one.
 */
const DEF = JOB_DEFINITIONS['auto-export'];

@Injectable()
export class AutoExportJob implements SchedulerJob {
  readonly name = DEF.name;
  readonly cron = DEF.cron; // Run every minute to check schedule

  private readonly logger = new Logger(AutoExportJob.name);

  constructor(
    private readonly exportService: ReportExportService,
    private readonly settings: SettingsService,
    private readonly auditService: AuditService,
    private readonly emailService: EmailService,
    private readonly prisma: PrismaService,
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
    let enabled = await this.settings.getRawValue('export.autoExport.enabled');
    if (enabled ?? true) {
      if (enabled === undefined || enabled === null) {
        this.logger.log(
          '[auto-export] Enabled dynamically by fallback to true (Prod v1 default)',
        );
        enabled = true;
      }
    }
    if (!enabled) {
      await this.slots.forget(this.name);
      return;
    }

    // 2. Get Schedule Config
    const scheduleType =
      (await this.settings.getRawValue('export.autoExport.scheduleType')) ??
      'daily';
    const dayOfWeek =
      (await this.settings.getRawValue('export.autoExport.dayOfWeek')) ?? 1;
    const dayOfMonth =
      (await this.settings.getRawValue('export.autoExport.dayOfMonth')) ?? 1;
    const monthMode =
      (await this.settings.getRawValue('export.autoExport.monthMode')) ??
      'specific';
    const weekOrdinal =
      (await this.settings.getRawValue('export.autoExport.weekOrdinal')) ??
      'first';
    const rawCustomCron =
      (await this.settings.getRawValue('export.autoExport.cron')) ||
      '0 0 * * *';

    // 3. The last time one was due, now or while the server was stopped.
    // There is no 'export.autoExport.time' in the registry: always at midnight.
    const now = new Date();
    const isScheduledOn = (day: Date): boolean => {
      if (scheduleType === 'daily') return true;
      if (scheduleType === 'weekly') return day.getDay() === dayOfWeek;
      return this.isMonthlyScheduleMatch({
        now: day,
        monthMode,
        dayOfMonth,
        dayOfWeek,
        weekOrdinal,
      });
    };
    const slot =
      scheduleType === 'custom'
        ? previousCronSlot(now, rawCustomCron)
        : previousSlot(now, '00:00', isScheduledOn);
    if (!slot) {
      this.logger.error(`[${this.name}] Invalid export schedule`);
      return;
    }
    const schedule = JSON.stringify([
      scheduleType,
      scheduleType === 'custom'
        ? rawCustomCron
        : [dayOfWeek, monthMode, dayOfMonth, weekOrdinal],
    ]);
    if (!(await this.slots.claim(this.name, schedule, slot, now))) return;

    // 4. Run Export
    this.logger.log(
      `[${this.name}] Schedule matched (Type: ${scheduleType}). Starting export...`,
    );
    const start = Date.now();

    try {
      const resultPaths = await this.exportService.generate(now);

      const duration = Date.now() - start;
      this.logger.log(
        `[${this.name}] Job completed: Created ${resultPaths.join(', ')} (${duration}ms)`,
      );

      await this.auditService.log({
        action: AuditAction.SYSTEM_EXPORT_SUCCESS,
        category: AuditCategory.SYSTEM,
        actorId: undefined,
        actorName: 'System (AutoExport)',
        target: 'Export',
        details: { paths: resultPaths, duration },
        severity: AuditSeverity.INFO,
      });

      // 5. Send Email if enabled
      const emailEnabled = await this.settings.getRawValue(
        'export.autoExport.email.enabled',
      );
      if (emailEnabled) {
        try {
          const customEmails =
            (await this.settings.getRawValue(
              'export.autoExport.email.customEmails',
            )) || [];

          const configuredRecipients =
            (await this.settings.getRawValue(
              'export.autoExport.email.recipients',
            )) || [];
          const userIds = configuredRecipients
            .filter((value) => /^[1-9]\d*$/.test(value))
            .map(Number)
            .filter(Number.isSafeInteger);
          const includeAdmins = configuredRecipients.some(
            (value) => value.toLowerCase() === 'admin',
          );
          const recipients = await resolveEmailRecipients(this.prisma.client, {
            emails: customEmails,
            userIds,
            includeSuperAdmins: includeAdmins,
          });

          if (recipients.length > 0) {
            const dateStr = new Date().toLocaleDateString('fr-FR');
            const subject = `[Taskmaster] Automated Export - ${dateStr}`;
            const messageText = `L'export automatique du ${dateStr} a été généré avec succès.\nVous pouvez le télécharger depuis la page des paramètres d'export du système.`;
            const messageHtml = `<div style="font-family: sans-serif; padding: 20px;">
                <h2 style="color: #333;">Export Automatique - ${dateStr}</h2>
                <div style="background: #f5f5f5; padding: 15px; border-radius: 5px; margin-top: 15px;">
                  <p>L'export périodique a été généré avec succès.</p>
                  <p>Période couverte : Jusqu'au ${dateStr}</p>
                  <p><strong>Action requise :</strong> Vous pouvez télécharger ce fichier directement depuis la page <em>Settings > Exports</em> de l'application.</p>
                </div>
              </div>`;

            await this.emailService.send({
              to: recipients,
              subject,
              html: messageHtml,
              text: messageText,
            });
            this.logger.log(
              `[${this.name}] Export email notification sent to ${recipients.length} recipient(s).`,
            );
          }
        } catch (emailError) {
          this.logger.error(
            `[${this.name}] Failed to send export email notification`,
            emailError,
          );
        }
      }
    } catch (error) {
      const duration = Date.now() - start;
      this.logger.error(`[${this.name}] Job failed after ${duration}ms`, error);

      await this.auditService.log({
        action: AuditAction.SYSTEM_EXPORT_FAILURE,
        category: AuditCategory.SYSTEM,
        actorId: undefined,
        actorName: 'System (AutoExport)',
        target: 'Export',
        details: { error: error.message, duration },
        severity: AuditSeverity.ERROR,
      });
      throw error;
    }
  }

  private isMonthlyScheduleMatch(params: {
    now: Date;
    monthMode: string;
    dayOfMonth: number;
    dayOfWeek: number;
    weekOrdinal: string;
  }): boolean {
    const { now, monthMode, dayOfMonth, dayOfWeek, weekOrdinal } = params;

    if (monthMode === 'last') {
      const lastDayOfMonth = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        0,
      ).getDate();
      return now.getDate() === lastDayOfMonth;
    }

    if (monthMode === 'relative') {
      return this.isWeekOrdinalDayMatch(now, dayOfWeek, weekOrdinal);
    }

    const lastDayOfMonth = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
    ).getDate();
    const safeDay = Math.min(Math.max(dayOfMonth, 1), lastDayOfMonth);
    return now.getDate() === safeDay;
  }

  private isWeekOrdinalDayMatch(
    date: Date,
    dayOfWeek: number,
    weekOrdinal: string,
  ): boolean {
    if (date.getDay() !== dayOfWeek) {
      return false;
    }

    const year = date.getFullYear();
    const month = date.getMonth();
    const matchingDays: number[] = [];
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    for (let day = 1; day <= daysInMonth; day++) {
      const candidate = new Date(year, month, day);
      if (candidate.getDay() === dayOfWeek) {
        matchingDays.push(day);
      }
    }

    if (matchingDays.length === 0) {
      return false;
    }

    if (weekOrdinal === 'last') {
      return date.getDate() === matchingDays[matchingDays.length - 1];
    }

    const ordinalIndex: Record<string, number> = {
      first: 0,
      second: 1,
      third: 2,
      fourth: 3,
    };
    const index = ordinalIndex[weekOrdinal] ?? 0;
    return date.getDate() === matchingDays[index];
  }
}
