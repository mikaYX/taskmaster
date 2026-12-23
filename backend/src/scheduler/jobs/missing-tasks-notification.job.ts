import { JobRunner } from '../job-runner.service';
import { JOB_DEFINITIONS } from '../job-definitions';
import { isWithinAlertCatchUp } from '../alert-catch-up';
import {
  dayBounds,
  InstanceService,
  occurrenceDay,
} from '../../tasks/instance.service';
import { dayOfColumn } from '../../common/utils/date.utils';
import { letOthersRun } from '../../common/utils/yield.util';
import { SettingsService } from '../../settings/settings.service';
import { loadPlanningContext } from '../../tasks/planning-context';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { UniqueDelivery } from '../../notifications/unique-delivery';
import type { SchedulerJob } from '../scheduler.interface';
import { PrismaService } from '../../prisma';
import { NotificationsService } from '../../notifications/notifications.service';

const DEF = JOB_DEFINITIONS['email-alerts'];

@Injectable()
export class MissingTasksNotificationJob implements SchedulerJob {
  readonly name = DEF.name;
  readonly cron = DEF.cron; // Every hour

  private readonly logger = new Logger(MissingTasksNotificationJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly instanceService: InstanceService,
    private readonly settings: SettingsService,
    private readonly runner: JobRunner,
  ) {
    this.runner.register(DEF, () => this.execute());
  }

  @Cron(DEF.cron, { name: DEF.name })
  handleCron() {
    return this.runner.run(DEF.name, 'cron');
  }

  async execute(): Promise<void> {
    this.logger.log('Checking for overdue task notifications...');

    const now = new Date();

    // Same 90-day look-back as the MISSING audit; archived tasks never alert.
    const lookBack = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    const runningStatuses = await this.prisma.client.status.findMany({
      where: {
        status: 'RUNNING',
        instanceDate: { gte: lookBack },
        task: { deletedAt: null },
      },
      include: {
        task: {
          include: { overrides: true },
        },
      },
    });

    const overdueTaskIds = new Set<number>();

    const { countryForSite, windowDefaults, fromCompletion, rulesFor } =
      await loadPlanningContext(this.prisma.client, this.settings);
    for (const status of runningStatuses) {
      await letOthersRun();
      const task = status.task;
      const day = dayOfColumn(status.instanceDate);
      const { start: rangeStart, end: rangeEnd } = dayBounds(
        day,
        task.timezone || 'UTC',
      );
      const context = await fromCompletion(task, rangeStart, rangeEnd);
      for (const instance of this.instanceService.computeInstances(
        task,
        rangeStart,
        rangeEnd,
        countryForSite(task.siteId),
        context,
        windowDefaults,
        rulesFor(task),
      )) {
        if (
          occurrenceDay(instance, task) === day &&
          instance.periodEnd &&
          instance.periodEnd < now &&
          isWithinAlertCatchUp(instance.periodEnd, now)
        ) {
          overdueTaskIds.add(status.taskId);
        }
      }
    }

    const delivery = new UniqueDelivery(this.prisma.client);
    const recentlyNotified = await delivery.recentOverdue([...overdueTaskIds]);
    const failures: unknown[] = [];
    for (const taskId of overdueTaskIds) {
      if (recentlyNotified.has(taskId)) continue;
      // One unreachable channel must not keep the alerts of the other tasks from leaving.
      try {
        await delivery.run(
          taskId,
          { type: 'overdue' },
          () =>
            this.notificationsService.dispatchTaskNotifications(
              taskId,
              'OVERDUE',
              {
                deliveryKey: 'hourly',
              },
            ),
          true,
        );
      } catch (error) {
        this.logger.error(`Failed to alert about task ${taskId}`, error);
        failures.push(error);
      }
    }
    if (failures.length) throw failures[0];

    if (overdueTaskIds.size > 0) {
      this.logger.log(`Dispatched OVERDUE notifications for missing tasks`);
    }
  }
}
