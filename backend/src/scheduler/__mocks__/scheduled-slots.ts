import { ScheduledSlotService } from '../scheduled-slot.service';

/** The real service on a settings table held in memory, which survives a restart of the job. */
export function memorySlots(rows = new Map<string, string>()) {
  const config = {
    findUnique: async ({ where }: { where: { key: string } }) => {
      const value = rows.get(where.key);
      return value === undefined ? null : { key: where.key, value };
    },
    upsert: async ({ create }: { create: { key: string; value: string } }) => {
      rows.set(create.key, create.value);
    },
    deleteMany: async ({ where }: { where: { key: string } }) => {
      rows.delete(where.key);
    },
  };
  return new ScheduledSlotService({ client: { config } } as never);
}
