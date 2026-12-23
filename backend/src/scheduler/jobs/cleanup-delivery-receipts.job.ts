import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma';
import { JobRunner } from '../job-runner.service';
import { JOB_DEFINITIONS } from '../job-definitions';
import type { SchedulerJob } from '../scheduler.interface';

/**
 * A receipt says that an alert already left, so that it is not sent twice. No job reads
 * an occurrence older than 366 days: past this age a receipt is never consulted again.
 */
const RECEIPT_RETENTION_DAYS = 400;

const DEF = JOB_DEFINITIONS['cleanup-delivery-receipts'];

@Injectable()
export class CleanupDeliveryReceiptsJob implements SchedulerJob {
  readonly name = DEF.name;
  readonly cron = DEF.cron;

  private readonly logger = new Logger(CleanupDeliveryReceiptsJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: JobRunner,
  ) {
    this.runner.register(DEF, () => this.execute());
  }

  @Cron(DEF.cron, { name: DEF.name })
  handleCron() {
    return this.runner.run(DEF.name, 'cron');
  }

  async execute(): Promise<void> {
    const cutoff = new Date(Date.now() - RECEIPT_RETENTION_DAYS * 86_400_000);
    const { count } = await this.prisma.client.notification.deleteMany({
      // The epoch marks rows of a former version that carry no date: left alone.
      where: { sentAt: { gt: new Date(0), lt: cutoff } },
    });
    if (count > 0) this.logger.log(`Removed ${count} old delivery receipts`);
  }
}
