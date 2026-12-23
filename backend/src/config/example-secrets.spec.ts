import { readFileSync } from 'fs';
import { join } from 'path';
import { findExampleSecrets, isExampleSecret } from './example-secrets';

describe('example secrets', () => {
  // The list must follow the files people copy to create their `.env`.
  it.each(['.env.docker.example', '.env.local.example'])(
    'recognises every secret of %s',
    (file) => {
      const text = readFileSync(join(__dirname, '../../..', file), 'utf8');
      const env = Object.fromEntries(
        [...text.matchAll(/^([A-Z_]+)=(.*)$/gm)].map((m) => [m[1], m[2]]),
      );
      expect(findExampleSecrets(env)).toEqual(
        expect.arrayContaining([
          'AUTH_SECRET',
          'BOOTSTRAP_SECRET',
          'BACKUP_ENCRYPTION_KEY',
        ]),
      );
    },
  );

  it('accepts a real value and an unknown variable', () => {
    expect(isExampleSecret('AUTH_SECRET', 'b64-Zk3/…')).toBe(false);
    expect(isExampleSecret('PORT', undefined)).toBe(false);
    expect(findExampleSecrets({ AUTH_SECRET: 'x', PORT: '3000' })).toEqual([]);
  });
});
