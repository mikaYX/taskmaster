import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { Permission } from './permissions.enum';

@Injectable()
export class ApiKeysService {
  constructor(private prisma: PrismaService) {}

  /**
   * Create a new API Key, limited to open sites.
   * Returns the raw key (only time it's visible).
   */
  async createKey(
    name: string,
    description: string | undefined,
    scopes: string[],
    expiresAt: Date | undefined,
    siteIds: number[],
  ): Promise<{ apiKey: string; id: number; prefix: string }> {
    const sites = [...new Set(siteIds)];
    const open = await this.prisma.client.site.count({
      where: { id: { in: sites }, isActive: true },
    });
    if (sites.length === 0 || open !== sites.length) {
      throw new BadRequestException(
        'An API key needs at least one site, and every site must be open',
      );
    }
    return this.issue(name, description, scopes, expiresAt, sites);
  }

  private async issue(
    name: string,
    description: string | undefined,
    scopes: string[],
    expiresAt: Date | undefined,
    siteIds: number[],
  ): Promise<{ apiKey: string; id: number; prefix: string }> {
    // 1. Strict Scope Validation
    const validScopes = Object.values(Permission);
    const invalidScopes = scopes.filter(
      (scope) => !validScopes.includes(scope as Permission),
    );

    if (invalidScopes.length > 0) {
      throw new BadRequestException(
        `Invalid scopes: ${invalidScopes.join(', ')}`,
      );
    }

    // 2. Robust Key Generation (Collision Avoidance)
    const rawKey = 'sk_' + randomBytes(32).toString('hex'); // sk_ + 64 chars
    const keyPrefix = rawKey.substring(0, 8); // "sk_" + 5 chars (8 total) because schema is VarChar(8)

    const hashedKey = this.hashKey(rawKey);

    const apiKey = await (this.prisma.client as any).apiKey.create({
      data: {
        name,
        description,
        keyPrefix,
        hashedKey,
        scopes,
        expiresAt,
        siteIds,
      },
    });

    return { apiKey: rawKey, id: apiKey.id, prefix: keyPrefix };
  }

  async validateKey(rawKey: string): Promise<any> {
    // Returns ApiKey entity or null
    const prefix = rawKey.substring(0, 8);

    // Handle potential prefix collisions by checking all matches
    const candidates = await (this.prisma.client as any).apiKey.findMany({
      where: { keyPrefix: prefix },
    });

    if (!candidates.length) return null;

    for (const apiKey of candidates) {
      if (
        apiKey.revokedAt ||
        (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date())
      ) {
        continue;
      }

      const isValid = this.verifyHash(rawKey, apiKey.hashedKey);
      if (isValid) {
        // Update lastUsedAt (fire and forget)
        await (this.prisma.client as any).apiKey.update({
          where: { id: apiKey.id },
          data: { lastUsedAt: new Date() },
        });
        return apiKey;
      }
    }

    return null; // No valid matching key found
  }

  async revoke(id: number) {
    return (this.prisma.client as any).apiKey.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
  }

  async rotate(
    id: number,
  ): Promise<{ apiKey: string; id: number; prefix: string }> {
    const existing = await (this.prisma.client as any).apiKey.findUnique({
      where: { id },
    });
    if (!existing || existing.revokedAt) {
      throw new BadRequestException('API Key not found or already revoked');
    }

    // The new key takes over the sites of the old one, whatever their state.
    const newKey = await this.issue(
      existing.name || `Rotated ${existing.keyPrefix}`,
      existing.description,
      existing.scopes as string[],
      existing.expiresAt,
      (existing.siteIds as number[] | null) ?? [],
    );
    await this.revoke(id);
    return newKey;
  }

  async list() {
    return (this.prisma.client as any).apiKey.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        description: true,
        keyPrefix: true,
        scopes: true,
        siteIds: true,
        lastUsedAt: true,
        createdAt: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
  }

  private hashKey(key: string): string {
    return createHash('sha256').update(key).digest('hex');
  }

  /**
   * Constant-time hash comparison.
   *
   * SECURITY (AUDIT.md Finding #2): plain `===` on hex strings is vulnerable to
   * timing side-channels — comparison aborts on the first divergent byte, so
   * an attacker on the local network can infer bytes from latency. We use
   * `crypto.timingSafeEqual` instead, with a length guard because it throws
   * when buffers have different sizes.
   *
   * Note: the underlying SHA-256 (unsalted) hash format is unchanged — a full
   * migration to bcrypt/Argon2id is tracked separately (AUDIT.md Phase B)
   * because it requires forced rotation of every existing API key.
   */
  private verifyHash(key: string, hash: string): boolean {
    const computed = this.hashKey(key);
    if (computed.length !== hash.length) return false;

    try {
      return timingSafeEqual(
        Buffer.from(computed, 'hex'),
        Buffer.from(hash, 'hex'),
      );
    } catch {
      // Malformed hash (non-hex chars) — treat as mismatch instead of throwing.
      return false;
    }
  }
}
