import { UnauthorizedException } from '@nestjs/common';
import {
  ExternalIdentity,
  externalIdOf,
  resolveExternalAccount,
} from './external-account';

type Row = Record<string, unknown> & { id: number; username: string };

/** The part of the users table the sign-in reads and writes. */
function table(...rows: Partial<Row>[]) {
  const users = rows.map((row, i) => ({
    id: i + 1,
    authProvider: 'OIDC',
    externalId: null,
    deletedAt: null,
    email: null,
    ...row,
  })) as Row[];
  const is = (value: unknown, wanted: unknown) =>
    wanted && typeof wanted === 'object' && 'equals' in wanted
      ? String(value).toLowerCase() === String(wanted.equals).toLowerCase()
      : value === wanted;
  const all = (where: Record<string, unknown>) =>
    users.filter((u) => Object.entries(where).every(([k, v]) => is(u[k], v)));
  const matching = (where: Record<string, unknown>) => all(where)[0] ?? null;
  return {
    users,
    findMany: jest.fn(async ({ where }) => all(where)),
    findFirst: jest.fn(async ({ where }) => matching(where)),
    findUnique: jest.fn(async ({ where }) => matching(where)),
    create: jest.fn(async ({ data }) => {
      if (matching({ username: data.username })) throw new Error('P2002');
      const row = { id: users.length + 1, deletedAt: null, ...data };
      users.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }) =>
      Object.assign(matching(where)!, data),
    ),
  };
}

const logger = { log: jest.fn(), warn: jest.fn() };

const person = (over: Partial<ExternalIdentity> = {}): ExternalIdentity => ({
  username: 'john',
  email: 'john@a.example',
  fullname: 'John',
  issuer: 'https://idp.example',
  providerUserId: 'sub-john',
  ...over,
});

const signIn = (
  db: ReturnType<typeof table>,
  identity: ExternalIdentity,
  provider: 'OIDC' | 'AZURE_AD' | 'SAML' = 'OIDC',
) => resolveExternalAccount(db as never, provider, identity, logger as never);

const linked = (over: Partial<Row> = {}): Partial<Row> => ({
  username: 'john',
  email: 'john@a.example',
  externalId: externalIdOf('https://idp.example', 'sub-john'),
  ...over,
});

describe('resolveExternalAccount', () => {
  it('records the identifier of the person when it creates the account', async () => {
    const db = table();

    await signIn(db, person());

    expect(db.users).toHaveLength(1);
    expect(db.users[0]).toMatchObject({
      username: 'john',
      authProvider: 'OIDC',
      role: 'USER',
      externalId: externalIdOf('https://idp.example', 'sub-john'),
    });
  });

  it('keeps the same account when the name and the address change', async () => {
    const db = table(linked());

    const account = await signIn(
      db,
      person({ username: 'johnny', email: 'johnny@b.example' }),
    );

    expect(account.id).toBe(1);
    expect(db.users).toHaveLength(1);
    expect(db.users[0]).toMatchObject({
      username: 'john',
      email: 'johnny@b.example',
    });
  });

  it('gives another person with the same short name their own account', async () => {
    const db = table(linked());

    const account = await signIn(
      db,
      person({ email: 'john@b.example', providerUserId: 'sub-other' }),
    );

    expect(account.id).toBe(2);
    expect(db.users[1].username).toBe('john@b.example');
    expect(db.users[0].email).toBe('john@a.example');
  });

  it('tells apart the same subject at two issuers', () => {
    expect(externalIdOf('https://one.example', 'sub')).not.toBe(
      externalIdOf('https://two.example', 'sub'),
    );
  });

  it('links an older account at its next sign-in, when the address matches', async () => {
    const db = table({ username: 'john', email: 'John@A.example' });

    const account = await signIn(db, person());

    expect(account.id).toBe(1);
    expect(db.users[0].externalId).toBe(
      externalIdOf('https://idp.example', 'sub-john'),
    );
    await expect(
      signIn(db, person({ providerUserId: 'sub-other' })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('finds an unlinked account by its address when the person was renamed', async () => {
    const db = table({ username: 'john', email: 'johnny@a.example' });

    const account = await signIn(
      db,
      person({ username: 'johnny', email: 'johnny@a.example' }),
    );

    expect(account.id).toBe(1);
    expect(db.users).toHaveLength(1);
  });

  it('finds the unlinked account of the second person with a short name', async () => {
    const db = table(linked(), {
      username: 'john@b.example',
      email: 'john@b.example',
    });

    const account = await signIn(
      db,
      person({ email: 'john@b.example', providerUserId: 'sub-two' }),
    );

    expect(account.id).toBe(2);
    expect(db.users).toHaveLength(2);
    expect(db.users[1].externalId).toBe(
      externalIdOf('https://idp.example', 'sub-two'),
    );
  });

  it('does not choose between two unlinked accounts with one address', async () => {
    const db = table(
      { username: 'john', email: 'john@a.example' },
      { username: 'jdoe', email: 'John@a.example' },
    );

    await expect(signIn(db, person())).rejects.toThrow(UnauthorizedException);
    expect(db.update).not.toHaveBeenCalled();
    expect(db.create).not.toHaveBeenCalled();
  });

  it.each([
    ['the address differs', person({ email: 'john@b.example' })],
    ['anyone can claim the address', person({ emailProvesOwnership: false })],
  ])('leaves an older account alone when %s', async (_name, identity) => {
    const db = table({ username: 'john', email: 'john@a.example' });

    await expect(signIn(db, identity)).rejects.toThrow(UnauthorizedException);

    expect(db.users).toHaveLength(1);
    expect(db.users[0].externalId).toBeNull();
  });

  it.each([
    ['a deleted account', linked({ deletedAt: new Date() }), person()],
    [
      'a deleted older account',
      { username: 'john', email: 'john@a.example', deletedAt: new Date() },
      person(),
    ],
    [
      'a local account with the same name',
      { username: 'john', authProvider: 'LOCAL' },
      person(),
    ],
    [
      'a new identifier for an address already linked',
      linked(),
      person({ providerUserId: 'sub-recreated' }),
    ],
    [
      'an identity without identifier',
      linked(),
      person({ providerUserId: '' }),
    ],
    [
      'an identity without issuer',
      { username: 'someone-else' },
      person({ issuer: '' }),
    ],
  ])('refuses %s', async (_name, row, identity) => {
    const db = table(row);

    await expect(signIn(db, identity)).rejects.toThrow(UnauthorizedException);
    expect(db.create).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it('uses the account made by a sign-in running at the same time', async () => {
    const db = table();
    db.create.mockImplementationOnce(async ({ data }) => {
      db.users.push({ id: 9, deletedAt: null, ...data });
      throw new Error('P2002');
    });

    await expect(signIn(db, person())).resolves.toMatchObject({ id: 9 });
  });
});
