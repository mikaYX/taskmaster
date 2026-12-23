import { JobRunner } from '../job-runner.service';
import { JOB_DEFINITIONS } from '../job-definitions';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { UniqueDelivery } from '../../notifications/unique-delivery';
import { addDays, endOfDay, startOfDay, subDays } from 'date-fns';
import type { SchedulerJob } from '../scheduler.interface';
import { PrismaService } from '../../prisma';
import { SettingsService } from '../../settings/settings.service';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  InstanceService,
  occurrenceDay,
  plannedSince,
} from '../../tasks/instance.service';
import { dayOfColumn } from '../../common/utils/date.utils';
import { letOthersRun } from '../../common/utils/yield.util';
import { loadPlanningContext } from '../../tasks/planning-context';

const INTERVAL_MS = 15 * 60_000; // match cron interval
/** A yearly occurrence can start long before its deadline. */
const LOOK_BACK_DAYS = 366;

const DEF = JOB_DEFINITIONS['email-reminders'];

@Injectable()
export class ReminderNotificationJob implements SchedulerJob {
  readonly name = DEF.name;
  readonly cron = DEF.cron; // Every 15 minutes

  private readonly logger = new Logger(ReminderNotificationJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly instanceService: InstanceService,
    private readonly runner: JobRunner,
  ) {
    this.runner.register(DEF, () => this.execute());
  }

  @Cron(DEF.cron, { name: DEF.name })
  handleCron() {
    return this.runner.run(DEF.name, 'cron');
  }

  async execute(): Promise<void> {
    const rows = await this.prisma.client.taskNotification.findMany({
      where: {
        notifyOnReminder: true,
        channel: { enabled: true },
        task: { deletedAt: null },
      },
      select: {
        id: true,
        taskId: true,
        reminderOffsetMinutes: true,
        createdAt: true,
        task: { include: { overrides: true } },
      },
    });
    if (rows.length === 0) return;

    const now = new Date();
    // Rounded so that the windows of two runs meet exactly: no gap, no overlap.
    const tick = Math.floor(now.getTime() / INTERVAL_MS) * INTERVAL_MS;
    const rangeStart = subDays(startOfDay(now), LOOK_BACK_DAYS);
    const longestOffset = Math.max(
      ...rows.map((row) => row.reminderOffsetMinutes),
    );
    // One more day: in the Americas the occurrence of the day is stored under the next UTC day.
    const rangeEnd = endOfDay(
      addDays(new Date(tick + longestOffset * 60_000), 1),
    );

    const tasks = new Map(rows.map((row) => [row.taskId, row.task]));

    // A RUNNING occurrence still has to be finished: only a closed one needs no reminder.
    const closedStatuses = await this.prisma.client.status.findMany({
      where: {
        taskId: { in: [...tasks.keys()] },
        instanceDate: { gte: rangeStart, lte: rangeEnd },
        status: { not: 'RUNNING' },
      },
      select: { taskId: true, instanceDate: true },
    });
    const closedDates = new Set(
      closedStatuses.map((s) => `${s.taskId}:${dayOfColumn(s.instanceDate)}`),
    );

    const { countryForSite, windowDefaults, fromCompletion, rulesFor } =
      await loadPlanningContext(this.prisma.client, this.settings);

    // Same schedule as the audit, so the reminder and the missed-task alert agree on the deadline.
    const openByTask = new Map<number, { date: string; deadline: Date }[]>();
    for (const [taskId, task] of tasks) {
      await letOthersRun();
      const fromCompletionCtx = await fromCompletion(
        task,
        rangeStart,
        rangeEnd,
      );

      const open: { date: string; deadline: Date }[] = [];
      for (const instance of this.instanceService.computeInstances(
        task,
        rangeStart,
        rangeEnd,
        countryForSite(task.siteId),
        fromCompletionCtx,
        windowDefaults,
        rulesFor(task),
      )) {
        const date = occurrenceDay(instance, task);
        if (instance.periodEnd && !closedDates.has(`${taskId}:${date}`)) {
          open.push({ date, deadline: instance.periodEnd });
        }
      }
      openByTask.set(taskId, open);
    }

    const due = rows.flatMap((row) => {
      const windowEnd = tick + row.reminderOffsetMinutes * 60_000;
      const windowStart = windowEnd - INTERVAL_MS;
      // Reminders that should have left earlier (server stopped, channel down) still do
      // while the deadline is ahead, unless nobody had asked for them at that time.
      const askedSince = Math.max(
        +row.createdAt,
        +(plannedSince(row.task) ?? 0),
      );
      return (openByTask.get(row.taskId) ?? [])
        .filter(({ deadline }) => +deadline <= windowEnd)
        .map((open) => ({ row, ...open, late: +open.deadline <= windowStart }))
        .filter(
          ({ deadline, late }) =>
            !late ||
            (deadline > now &&
              +deadline - row.reminderOffsetMinutes * 60_000 >= askedSince),
        );
    });

    const delivery = new UniqueDelivery(this.prisma.client);
    const alreadySent = await delivery.reminderReceipts(
      due
        .filter(({ late }) => late)
        .map(({ row, date }) => ({
          taskId: row.taskId,
          notificationId: row.id,
          date,
        })),
    );
    let dispatched = 0;
    for (const { row, date, deadline, late } of due) {
      if (late && alreadySent.has(`${row.id}:${date}`)) continue;
      try {
        const sent = await delivery.run(
          row.taskId,
          {
            type: 'reminder',
            notificationId: row.id,
            date,
            deadline,
          },
          () =>
            this.notificationsService.dispatchTaskNotifications(
              row.taskId,
              'REMINDER',
              {
                notificationId: row.id,
                instanceDate: date,
                deadline,
                awaitDelivery: true,
              },
            ),
        );
        if (sent) dispatched++;
      } catch (err: unknown) {
        this.logger.error(
          `Failed to dispatch REMINDER notification for task ${row.taskId}`,
          err,
        );
      }
    }

    if (dispatched > 0) {
      this.logger.log(`Dispatched ${dispatched} REMINDER notification(s)`);
    }
  }
}
