export const MASK = '***';

/** Words that mark a field as secret, matched anywhere in its name, whatever the case. */
export const SECRET_FIELD_WORDS = [
  'password',
  'passphrase',
  'secret',
  'token',
  'ticket',
  'apikey',
  'api_key',
  'privatekey',
  'private_key',
  'credential',
  'recovery',
  'decryptionkey',
  'confirmation',
] as const;

const SECRET_FIELD = new RegExp(SECRET_FIELD_WORDS.join('|'), 'i');

/**
 * Copy of `value` where the texts and numbers held by a secret field are masked,
 * at any depth. Flags and empty values stay readable: they reveal nothing and
 * tell whether something was provided.
 */
export function maskSecrets<T>(value: T, hidden = false): T {
  if (Array.isArray(value)) {
    return value.map((item) => maskSecrets(item, hidden)) as T;
  }
  if (value instanceof Date) return value;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        maskSecrets(item, hidden || SECRET_FIELD.test(key)),
      ]),
    ) as T;
  }
  const isReadable =
    value === '' ||
    value === '[REDACTED]' || // already masked by AuditService.logDiff
    (typeof value !== 'string' && typeof value !== 'number');
  return hidden && !isReadable ? (MASK as T) : value;
}
