/** Values shipped in `.env.docker.example` and `.env.local.example`: public, so never secret. */
const EXAMPLE_VALUES: Readonly<Record<string, string>> = {
  AUTH_SECRET: 'your-32-characters-minimum-secret-key-change-it',
  BOOTSTRAP_SECRET: 'your-bootstrap-secret-min-16-chars',
  BACKUP_ENCRYPTION_KEY: 'your-secure-encryption-key-min-32-chars',
  POSTGRES_PASSWORD: 'change-me',
};

export function isExampleSecret(name: string, value: unknown): boolean {
  return typeof value === 'string' && value.trim() === EXAMPLE_VALUES[name];
}

/** Names of the variables still set to the value of the example files. */
export function findExampleSecrets(env: Record<string, unknown>): string[] {
  return Object.keys(EXAMPLE_VALUES).filter((name) =>
    isExampleSecret(name, env[name]),
  );
}
