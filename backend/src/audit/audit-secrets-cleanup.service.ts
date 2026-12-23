import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { maskSecrets, SECRET_FIELD_WORDS } from './audit-secrets';

export const AUDIT_SECRETS_MASKED_AT = 'audit.secrets_masked_at';
const BATCH_SIZE = 500;

/**
 * Masks, once, the secret values that former versions wrote in the audit log.
 * Rows, dates and authors are kept. A failure is retried at the next start.
 */
@Injectable()
export class AuditSecretsCleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuditSecretsCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Not waited for: the server only answers once this hook is over. */
  onApplicationBootstrap(): void {
    void this.maskFormerEntries();
  }

  /** Never throws. */
  async maskFormerEntries(): Promise<void> {
    try {
      const { config } = this.prisma.client;
      const where = { key: AUDIT_SECRETS_MASKED_AT };
      if (await config.findUnique({ where })) return;

      const masked = await this.maskExistingRows();
      await config.createMany({
        data: [{ ...where, value: new Date().toISOString() }],
        skipDuplicates: true,
      });
      if (masked > 0) this.logger.log(`${masked} audit entries masked`);
    } catch (error) {
      this.logger.error(
        'Could not mask the audit log, it will be retried at the next start',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private async maskExistingRows(): Promise<number> {
    const { auditLog } = this.prisma.client;
    let masked = 0;
    let lastId = 0;
    for (;;) {
      const rows = await auditLog.findMany({
        where: {
          id: { gt: lastId },
          OR: SECRET_FIELD_WORDS.map((word) => ({
            details: { contains: word, mode: 'insensitive' as const },
          })),
        },
        select: { id: true, details: true },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
      });
      for (const { id, details } of rows) {
        const clean = maskDetails(details);
        if (clean === details) continue;
        await auditLog.update({ where: { id }, data: { details: clean } });
        masked++;
      }
      if (rows.length < BATCH_SIZE) return masked;
      lastId = rows[rows.length - 1].id;
    }
  }
}

function maskDetails(details: string | null): string | null {
  if (!details) return details;
  try {
    return JSON.stringify(maskSecrets(JSON.parse(details)));
  } catch {
    return details; // free text written by hand: nothing to recognise in it
  }
}
