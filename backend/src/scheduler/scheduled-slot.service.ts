import { Injectable, Logger } from '@nestjs/common';
import cronParser from 'cron-parser';
import { PrismaService } from '../prisma';

/** A month, and the few days a schedule on the 31st can need on top of it. */
const LOOK_BACK_DAYS = 62;
const MINUTE_MS = 60_000;
export const LAST_SLOT_PREFIX = 'scheduler.last_slot.';

/** The last time a schedule asked for something, at or before `now`; null when it never did. */
export function previousSlot(
  now: Date,
  time: string,
  isScheduledOn: (day: Date) => boolean,
): Date | null {
  const [hours, minutes] = time.split(':').map(Number);
  for (let back = 0; back <= LOOK_BACK_DAYS; back++) {
    const slot = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - back,
      hours,
      minutes,
    );
    if (slot <= now && isScheduledOn(slot)) return slot;
  }
  return null;
}

/** Same for a cron expression; null when it is not a valid one. */
export function previousCronSlot(now: Date, expression: string): Date | null {
  try {
    // `prev()` excludes its own start.
    const currentDate = new Date(now.getTime() + 1);
    return cronParser.parse(expression, { currentDate }).prev().toDate();
  } catch {
    return null;
  }
}

interface LastSlot {
  schedule: string;
  slot: string;
}

/**
 * Remembers the last time each configurable job (backup, export) was due, so that the
 * one missed while the server was stopped or busy is done as soon as possible: once,
 * and never twice for the same time.
 */
@Injectable()
export class ScheduledSlotService {
  private readonly logger = new Logger(ScheduledSlotService.name);

  constructor(private readonly prisma: PrismaService) {}

  private keyOf(job: string): string {
    return `${LAST_SLOT_PREFIX}${job}`;
  }

  /**
   * Whether the job has to run now. The slot is recorded at once: a run that fails is
   * reported by the job, and not started again every minute.
   */
  async claim(
    job: string,
    schedule: string,
    slot: Date,
    now: Date,
  ): Promise<boolean> {
    const last = await this.read(job);
    // First start, or schedule just changed: what came before was never asked for.
    const isDue =
      last?.schedule === schedule
        ? slot > new Date(last.slot)
        : now.getTime() - slot.getTime() < MINUTE_MS;

    if (last?.schedule !== schedule || slot > new Date(last.slot)) {
      const value = JSON.stringify({
        schedule,
        slot: slot.toISOString(),
      } satisfies LastSlot);
      const key = this.keyOf(job);
      await this.prisma.client.config.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    }
    if (isDue && now.getTime() - slot.getTime() >= MINUTE_MS) {
      this.logger.warn(
        `[${job}] Missed on ${slot.toISOString()}, running it now`,
      );
    }
    return isDue;
  }

  /** The job was turned off: what it does not do meanwhile is not to be caught up. */
  async forget(job: string): Promise<void> {
    await this.prisma.client.config.deleteMany({
      where: { key: this.keyOf(job) },
    });
  }

  private async read(job: string): Promise<LastSlot | null> {
    const row = await this.prisma.client.config.findUnique({
      where: { key: this.keyOf(job) },
    });
    if (!row) return null;
    try {
      const value = JSON.parse(row.value) as LastSlot;
      return Number.isNaN(Date.parse(value.slot)) ? null : value;
    } catch {
      return null;
    }
  }
}
