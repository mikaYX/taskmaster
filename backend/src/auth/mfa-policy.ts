import type { SettingsService } from '../settings/settings.service';

/** Settings that make MFA compulsory for a role, on top of `auth.mfa.required`. */
const REQUIRED_BY_ROLE = {
  SUPER_ADMIN: [
    'auth.requirements.admin.mfa',
    'security.enforcement.mfa.admin',
  ],
  MANAGER: ['auth.requirements.user.mfa', 'security.enforcement.mfa.manager'],
  USER: ['auth.requirements.user.mfa', 'security.enforcement.mfa.user'],
} as const;

/**
 * Does this account have to use MFA? Only the accounts that sign in with a
 * password here: for SSO the identity provider decides, and a TV account
 * (GUEST) is a screen nobody can touch.
 */
export async function isMfaRequired(
  settings: Pick<SettingsService, 'getRawValue'>,
  user: { role: string; authProvider: string },
): Promise<boolean> {
  if (user.authProvider !== 'LOCAL' && user.authProvider !== 'LDAP')
    return false;
  const roleKeys = REQUIRED_BY_ROLE[user.role as keyof typeof REQUIRED_BY_ROLE];
  if (!roleKeys) return false;

  // "MFA disabled" is saved as an empty list of methods and wins over the rest.
  const [methods, ...required] = await Promise.all(
    (['auth.mfa.methods', 'auth.mfa.required', ...roleKeys] as const).map(
      (key) => settings.getRawValue(key),
    ),
  );
  if (methods === '') return false;
  return required.some((value) => String(value) === 'true');
}
