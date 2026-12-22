import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma';

export const PLANNING_RULES_SINCE = 'planning.rules_since';

/**
 * Remembers when the corrected calendar rules started. The audit reads 90 days back:
 * without this, an update would mark as missed the days the former rules had left out.
 */
@Injectable()
export class PlanningRulesSinceService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    const { config, task } = this.prisma.client;
    const known = await config.findUnique({
      where: { key: PLANNING_RULES_SINCE },
    });
    if (known) return;
    // A new installation has no history to protect.
    const since = (await task.count()) > 0 ? new Date() : new Date(0);
    await config.createMany({
      data: [{ key: PLANNING_RULES_SINCE, value: since.toISOString() }],
      skipDuplicates: true,
    });
  }
}
