import { SetMetadata } from '@nestjs/common';

/** Reachable while a compulsory account step (password, MFA, passkey) is still pending. */
export const IS_PASSKEY_EXEMPT_KEY = 'isPasskeyExempt';
export const PasskeyExempt = () => SetMetadata(IS_PASSKEY_EXEMPT_KEY, true);
