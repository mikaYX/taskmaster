import { maskSecrets } from './audit-secrets';

describe('maskSecrets', () => {
  it('masks secret fields at any depth and keeps the rest', () => {
    const body = {
      username: 'alice',
      password: 'Temp-1!',
      nested: [{ clientSecret: 'abc', site: { code: 'PAR' } }],
      mfaToken: 123456,
    };
    expect(maskSecrets(body)).toEqual({
      username: 'alice',
      password: '***',
      nested: [{ clientSecret: '***', site: { code: 'PAR' } }],
      mfaToken: '***',
    });
    // The request body itself is still used by the handler.
    expect(body.password).toBe('Temp-1!');
  });

  it('leaves what is already masked', () => {
    const details = { password: { from: '[REDACTED]', to: '[REDACTED]' } };
    expect(maskSecrets(details)).toEqual(details);
  });

  it('masks both sides of a recorded change', () => {
    expect(
      maskSecrets({ 'auth.ldap.bindPassword': { from: 'old', to: 'new' } }),
    ).toEqual({ 'auth.ldap.bindPassword': { from: '***', to: '***' } });
  });

  it('keeps flags, empty values and dates readable', () => {
    const since = new Date(0);
    const details = {
      mustChangePassword: true,
      password: '',
      token: null,
      tokenIssuedAt: since,
    };
    expect(maskSecrets(details)).toEqual(details);
  });
});
