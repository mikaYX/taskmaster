import {
  Controller,
  Post,
  UseGuards,
  Req,
  Body,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PasskeyExempt } from './decorators/passkey-exempt.decorator';
import {
  AuthRateLimit,
  AuthRateLimitGuard,
  AuthRateLimitType,
} from './guards/auth-rate-limit.guard';
import { AuthService } from './auth.service';
import { MfaService } from './mfa.service';
import { REFRESH_COOKIE_NAME } from './auth-cookies';
import { DisableMfaDto, EnableMfaDto } from './dto/mfa.dto';
import { JwtPayload } from './strategies/jwt.strategy';
import { PrismaService } from '../prisma';
import { Audit } from '../audit/decorators/audit.decorator';
import { AuditAction, AuditCategory } from '../audit/audit.constants';

@Controller('auth/mfa')
export class MfaController {
  constructor(
    private readonly mfaService: MfaService,
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  @UseGuards(JwtAuthGuard)
  @PasskeyExempt()
  @Post('generate')
  @HttpCode(HttpStatus.OK)
  async generate(@Req() req: any) {
    const user = req.user as JwtPayload;
    if (!user?.sub) {
      throw new UnauthorizedException('Invalid token payload');
    }

    // Fetch email or use username as fallback for the authenticator app label
    const dbUser = await this.prisma.client.user.findUnique({
      where: { id: user.sub },
      select: { email: true, username: true },
    });
    const identifier = dbUser?.email || dbUser?.username || 'user';

    const result = await this.mfaService.generateMfaSecret(
      user.sub,
      identifier,
    );
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @PasskeyExempt()
  @Audit({
    action: AuditAction.AUTH_MFA_ENABLED,
    category: AuditCategory.AUTH,
  })
  @Post('enable')
  @HttpCode(HttpStatus.OK)
  async enable(@Req() req: any, @Body() body: EnableMfaDto) {
    const user = req.user as JwtPayload;
    const recoveryCodes = await this.mfaService.enableMfa(user.sub, body.token);
    await this.authService.invalidateSession(user.sub);
    return {
      message: 'MFA successfully enabled',
      recoveryCodes,
    };
  }

  // Same attempt limits as a sign-in: a password or a code is checked here too.
  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @AuthRateLimit(AuthRateLimitType.LOGIN)
  @Audit({
    action: AuditAction.AUTH_MFA_DISABLED,
    category: AuditCategory.AUTH,
  })
  @Post('disable')
  @HttpCode(HttpStatus.OK)
  async disable(@Req() req: any, @Body() body: DisableMfaDto) {
    const user = req.user as JwtPayload;
    await this.mfaService.disableMfa(user.sub, body.confirmation);
    await this.authService.revokeSessions(
      user.sub,
      req.cookies?.[REFRESH_COOKIE_NAME],
    );
    return { message: 'MFA successfully disabled' };
  }
}
