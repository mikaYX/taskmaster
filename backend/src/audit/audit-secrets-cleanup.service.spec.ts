import type { PrismaService } from '../prisma/prisma.service';
import {
  AUDIT_SECRETS_MASKED_AT,
  AuditSecretsCleanupService,
} from './audit-secrets-cleanup.service';

function build(
  rows: { id: number; details: string | null }[],
  { done = false } = {},
) {
  const client = {
    config: {
      findUnique: jest.fn().mockResolvedValue(done ? { value: 'x' } : null),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: {
      findMany: jest.fn(({ where, take }) =>
        Promise.resolve(
          rows.filter((row) => row.id > where.id.gt).slice(0, take),
        ),
      ),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const service = new AuditSecretsCleanupService({
    client,
  } as unknown as PrismaService);
  return { client, service };
}

const entry = (password: string) =>
  JSON.stringify({ method: 'POST', body: { username: 'bob', password } });

describe('AuditSecretsCleanupService', () => {
  it('masks the secret values and remembers it is done', async () => {
    const { client, service } = build([{ id: 4, details: entry('Temp-1!') }]);
    await service.maskFormerEntries();
    expect(client.auditLog.update).toHaveBeenCalledWith({
      where: { id: 4 },
      data: { details: entry('***') },
    });
    expect(client.config.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ key: AUDIT_SECRETS_MASKED_AT })],
      }),
    );
  });

  it('leaves clean rows and free text alone', async () => {
    const { client, service } = build([
      { id: 1, details: entry('***') },
      { id: 2, details: 'password renewed by phone' },
      { id: 3, details: null },
    ]);
    await service.maskFormerEntries();
    expect(client.auditLog.update).not.toHaveBeenCalled();
  });

  it('goes through every batch', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      id: i + 1,
      details: entry('Temp-1!'),
    }));
    const { client, service } = build(rows);
    await service.maskFormerEntries();
    expect(client.auditLog.update).toHaveBeenCalledTimes(1001);
  });

  it('runs once', async () => {
    const { client, service } = build([], { done: true });
    await service.maskFormerEntries();
    expect(client.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('never prevents the start, and retries at the next one', async () => {
    const { client, service } = build([]);
    client.auditLog.findMany.mockRejectedValue(new Error('timeout'));
    await expect(service.maskFormerEntries()).resolves.toBeUndefined();
    expect(client.config.createMany).not.toHaveBeenCalled();
  });

  it('does not keep the server waiting: a long log takes a while', () => {
    const { client, service } = build([]);
    client.config.findUnique.mockReturnValue(new Promise(() => undefined));
    expect(service.onApplicationBootstrap()).toBeUndefined();
    expect(client.config.findUnique).toHaveBeenCalled();
  });
});
