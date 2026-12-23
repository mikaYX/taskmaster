import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { addDays, endOfDay, startOfDay, subDays } from 'date-fns';
import { JobRunner } from '../job-runner.service';
import { JOB_DEFINITIONS } from '../job-definitions';
import type { SchedulerJob } from '../scheduler.interface';
import { ALERT_CATCH_UP_MS } from '../alert-catch-up';
import { PrismaService } from '../../prisma';
import { SettingsService } from '../../settings/settings.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { UniqueDelivery } from '../../notifications/unique-delivery';
import { InstanceService, occurrenceDay } from '../../tasks/instance.service';
import { dayOfColumn } from '../../common/utils/date.utils';
import { letOthersRun } from '../../common/utils/yield.util';
import { loadPlanningContext } from '../../tasks/planning-context';

/** A yearly occurrence can start long before its deadline. */
const LOOK_BACK_DAYS = 366;
const HOUR_MS = 3_600_000;

const DEF = JOB_DEFINITIONS['task-escalation'];

/**
 * Escalates the occurrences still MISSING, or FAILED without a closed corrective
 * action, once the delay of their task has passed after the deadline.
 */
@Injectable()
export class TaskEscalationJob implements SchedulerJob {
  readonly name = DEF.name;
  readonly cron = DEF.cron;

  private readonly logger = new Logger(TaskEscalationJob.name);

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
    const rows = await this.prisma.client.taskEscalation.findMany({
      where: { task: { deletedAt: null } },
      include: { task: { include: { overrides: true } } },
    });
    if (rows.length === 0) return;

    const now = new Date();
    const rangeStart = subDays(startOfDay(now), LOOK_BACK_DAYS);
    // One more day: in the Americas the occurrence of the day is stored under the next UTC day.
    const rangeEnd = endOfDay(addDays(now, 1));
    const taskIds = rows.map((row) => row.taskId);
    const where = {
      taskId: { in: taskIds },
      instanceDate: { gte: rangeStart, lte: rangeEnd },
    };
    const [unresolved, closedActions] = await Promise.all([
      this.prisma.client.status.findMany({
        where: { ...where, status: { in: ['MISSING', 'FAILED'] } },
        select: { taskId: true, instanceDate: true, status: true },
      }),
      this.prisma.client.correctiveAction.findMany({
        where: { ...where, state: 'CLOSED' },
        select: { taskId: true, instanceDate: true },
      }),
    ]);
    if (unresolved.length === 0) return;

    const key = (taskId: number, date: Date) =>
      `${taskId}:${dayOfColumn(date)}`;
    const handled = new Set(
      closedActions.map((a) => key(a.taskId, a.instanceDate)),
    );
    const states = new Map(
      unresolved.map((s) => [key(s.taskId, s.instanceDate), s.status]),
    );

    const delivery = new UniqueDelivery(this.prisma.client);
    const delivered = await delivery.escalationReceipts(taskIds);
    const { countryForSite, windowDefaults, fromCompletion, rulesFor } =
      await loadPlanningContext(this.prisma.client, this.settings);

    for (const row of rows) {
      await letOthersRun();
      try {
        const instances = this.instanceService.computeInstances(
          row.task,
          rangeStart,
          rangeEnd,
          countryForSite(row.task.siteId),
          await fromCompletion(row.task, rangeStart, rangeEnd),
          windowDefaults,
          rulesFor(row.task),
        );
        for (const instance of instances) {
          const deadline = instance.periodEnd;
          if (!deadline || deadline < row.enabledAt) continue;
          const late = +now - (+deadline + row.delayHours * HOUR_MS);
          // Not due yet, or too old to be worth waking someone up for.
          if (late < 0 || late > ALERT_CATCH_UP_MS) continue;

          const date = occurrenceDay(instance, row.task);
          const occurrence = `${row.taskId}:${date}`;
          const status = states.get(occurrence);
          if (status !== 'MISSING' && status !== 'FAILED') continue;
          if (status === 'FAILED' && handled.has(occurrence)) continue;
          if (delivered.has(occurrence)) continue;

          try {
            await delivery.run(row.taskId, { type: 'escalation', date }, () =>
              this.notificationsService.dispatchEscalation(row, {
                instanceDate: date,
                deadline,
                status,
              }),
            );
          } catch (error) {
            this.logger.error(
              `Failed to escalate task ${row.taskId} (${date})`,
              error,
            );
          }
        }
      } catch (error) {
        this.logger.error(
          `Failed to evaluate the escalation of task ${row.taskId}`,
          error,
        );
      }
    }
  }
}
