import { Logger, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PrismaService } from '../prisma';

/** What an identity provider says about who signed in. */
export interface ExternalIdentity {
  username: string;
  email: string;
  fullname: string;
  /** Who vouches for the identifier: `iss` (OIDC), tenant (Azure AD), assertion issuer (SAML). */
  issuer: string;
  /** Identifier of the person at that issuer, which survives a rename. */
  providerUserId: string;
  /** False when anyone can put this address on their identity (multi-tenant Azure AD). */
  emailProvesOwnership?: boolean;
}

export type ExternalProvider = 'OIDC' | 'AZURE_AD' | 'SAML';

/** The value kept in `users.external_id`: of a fixed length, whatever the provider sends. */
export const externalIdOf = (issuer: string, providerUserId: string): string =>
  createHash('sha256')
    .update(JSON.stringify([issuer, providerUserId]))
    .digest('hex');

/**
 * Finds or creates the account of a person signed in by an identity provider.
 *
 * The account is recognised by the identifier the provider gives the person, not
 * by the user name: two people with the same name before the `@` get two accounts,
 * and a rename keeps the same one.
 */
export async function resolveExternalAccount(
  users: PrismaService['client']['user'],
  provider: ExternalProvider,
  identity: ExternalIdentity,
  logger: Logger,
): Promise<{ id: number; username: string }> {
  const username = identity.username.trim().toLowerCase();
  const email = identity.email.trim().toLowerCase();
  const profile = { email: identity.email, fullname: identity.fullname };
  const select = { id: true, username: true } as const;

  const refuse = (reason: string) => {
    logger.warn(
      `[AUTH-AUDIT] ${provider} sign-in refused for '${username}': ${reason}`,
    );
    return new UnauthorizedException(
      'Please authenticate using your regular credentials or the correct Identity Provider.',
    );
  };

  if (!identity.issuer || !identity.providerUserId) {
    throw refuse('the provider sent no identifier');
  }
  const externalId = externalIdOf(identity.issuer, identity.providerUserId);

  const create = async (name: string) => {
    logger.log(`JIT provisioning user from ${provider}: ${name}`);
    try {
      return await users.create({
        data: {
          username: name,
          ...profile,
          authProvider: provider,
          externalId,
          role: 'USER',
        },
        select,
      });
    } catch (error) {
      // Two first sign-ins at once: the other one made the account.
      const made = await users.findFirst({
        where: { authProvider: provider, externalId, deletedAt: null },
        select,
      });
      if (made) return made;
      throw error;
    }
  };

  const linked = await users.findFirst({
    where: { authProvider: provider, externalId },
    select: { ...select, deletedAt: true },
  });
  if (linked) {
    if (linked.deletedAt) throw refuse('the account is deleted');
    return users.update({ where: { id: linked.id }, data: profile, select });
  }

  // An account without identifier (made by an earlier version, or unlinked by an
  // administrator) is claimed through its e-mail address, whatever its name.
  const unlinked = (
    await users.findMany({
      where: {
        authProvider: provider,
        externalId: null,
        email: { equals: email, mode: 'insensitive' },
      },
      select: { ...select, email: true, deletedAt: true },
    })
  ).filter((account) => account.email?.toLowerCase() === email);
  if (unlinked.length > 0) {
    if (identity.emailProvesOwnership === false) {
      throw refuse('the e-mail address does not show who this is');
    }
    const live = unlinked.filter((account) => !account.deletedAt);
    if (live.length === 0) throw refuse('the account is deleted');
    if (live.length > 1) {
      throw refuse(
        'several accounts without identifier have this e-mail address',
      );
    }
    return users.update({
      where: { id: live[0].id },
      data: { ...profile, externalId },
      select,
    });
  }

  const named = await users.findUnique({
    where: { username },
    select: { ...select, authProvider: true, email: true, externalId: true },
  });
  if (!named) return create(username);
  if (named.authProvider !== provider) {
    throw refuse('the name belongs to an account of another kind');
  }
  if (!named.externalId) {
    throw refuse(
      'the account has no identifier yet, and its e-mail address is another one',
    );
  }

  // The name belongs to another identity.
  if (named.email?.trim().toLowerCase() === email) {
    throw refuse('another identifier is recorded for this e-mail address');
  }
  if (
    username === email ||
    (await users.findUnique({ where: { username: email }, select }))
  ) {
    throw refuse('the name is taken');
  }
  return create(email);
}
