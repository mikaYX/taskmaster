import { isMfaRequired } from './mfa-policy';

describe('isMfaRequired', () => {
  const settingsWith = (values: Record<string, string>) =>
    ({
      getRawValue: (key: string) =>
        Promise.resolve(
          values[key] ??
            (key === 'auth.mfa.methods' ? 'authenticator' : 'false'),
        ),
    }) as never;
  const required = (
    values: Record<string, string>,
    role: string,
    authProvider = 'LOCAL',
  ) => isMfaRequired(settingsWith(values), { role, authProvider });

  it('is optional by default', async () => {
    for (const role of ['SUPER_ADMIN', 'MANAGER', 'USER']) {
      expect(await required({}, role)).toBe(false);
    }
  });

  it('covers every role with the global setting', async () => {
    const values = { 'auth.mfa.required': 'true' };
    for (const role of ['SUPER_ADMIN', 'MANAGER', 'USER']) {
      expect(await required(values, role)).toBe(true);
    }
  });

  it.each([
    ['auth.requirements.admin.mfa', ['SUPER_ADMIN']],
    ['auth.requirements.user.mfa', ['MANAGER', 'USER']],
    ['security.enforcement.mfa.admin', ['SUPER_ADMIN']],
    ['security.enforcement.mfa.manager', ['MANAGER']],
    ['security.enforcement.mfa.user', ['USER']],
  ])('%s covers %p only', async (key, roles) => {
    for (const role of ['SUPER_ADMIN', 'MANAGER', 'USER']) {
      expect(await required({ [key]: 'true' }, role)).toBe(
        roles.includes(role),
      );
    }
  });

  it('leaves SSO accounts and TV screens alone', async () => {
    const values = { 'auth.mfa.required': 'true' };
    expect(await required(values, 'USER', 'LDAP')).toBe(true);
    for (const provider of ['SAML', 'OIDC', 'AZURE_AD']) {
      expect(await required(values, 'USER', provider)).toBe(false);
    }
    expect(await required(values, 'GUEST')).toBe(false);
  });

  it('is never required while MFA is disabled', async () => {
    const values = {
      'auth.mfa.methods': '',
      'auth.requirements.admin.mfa': 'true',
    };
    expect(await required(values, 'SUPER_ADMIN')).toBe(false);
  });
});
