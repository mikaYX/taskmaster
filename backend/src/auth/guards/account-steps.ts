import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { AuthService } from '../auth.service';
import { IS_PASSKEY_EXEMPT_KEY } from '../decorators/passkey-exempt.decorator';

/**
 * A signed-in account reaches the API only once its compulsory steps are done:
 * renew a temporary password, enrol MFA, enrol a passkey. The routes those steps
 * need carry `@PasskeyExempt()`. API keys are not accounts and have no steps.
 */
export async function assertAccountStepsDone(
  context: ExecutionContext,
  reflector: Reflector,
  authService: AuthService,
  user: { sub?: number; role?: string } | undefined,
): Promise<void> {
  if (!user?.sub || user.role === 'API_KEY') return;

  const isExempt = reflector.getAllAndOverride<boolean>(IS_PASSKEY_EXEMPT_KEY, [
    context.getHandler(),
    context.getClass(),
  ]);
  if (isExempt) return;

  const session = await authService.getSession(user.sub);
  // The account was deleted after its token was issued.
  if (!session) throw new UnauthorizedException();

  const refuse = (code: string, message: string) =>
    new ForbiddenException({ statusCode: 403, message, code });

  if (session.mustChangePassword) {
    throw refuse(
      'PASSWORD_CHANGE_REQUIRED',
      'The password must be changed to access this resource.',
    );
  }
  if (session.mfaPolicy === 'required' && !session.hasMfa) {
    throw refuse(
      'MFA_REQUIRED',
      'Two-factor authentication must be set up to access this resource.',
    );
  }
  if (session.passkeyPolicy === 'required' && !session.hasPasskey) {
    throw refuse(
      'PASSKEY_REQUIRED',
      'Passkey configuration is required to access this resource.',
    );
  }
}
