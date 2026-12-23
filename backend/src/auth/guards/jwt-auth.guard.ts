import { Injectable, ExecutionContext } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ClsService } from 'nestjs-cls';
import { Reflector } from '@nestjs/core';
import { AuthService } from '../auth.service';
import { assertAccountStepsDone } from './account-steps';
import { assertGuestAllowed } from './guest-allowlist';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private readonly cls: ClsService,
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowed = await super.canActivate(context);
    if (allowed) {
      const req = context.switchToHttp().getRequest();
      // Deny by default for TV accounts, before anything else is evaluated.
      assertGuestAllowed(req);
      if (req.user) {
        this.cls.set('user', req.user);
      }
      const siteHeader = req.headers['x-site-id'];
      if (siteHeader) {
        const parsed = parseInt(String(siteHeader), 10);
        if (!isNaN(parsed)) {
          this.cls.set('selectedSiteId', parsed);
        }
      }

      await assertAccountStepsDone(
        context,
        this.reflector,
        this.authService,
        req.user,
      );
    }
    return allowed as boolean;
  }
}
