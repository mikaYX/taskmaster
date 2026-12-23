import {
  Controller,
  Get,
  Post,
  Body,
  Delete,
  Param,
  UseGuards,
  Req,
  Res,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PasskeysService } from './passkeys.service';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards';
import { CurrentUser } from './decorators';
import { PasskeyExempt } from './decorators/passkey-exempt.decorator';
import { Audit } from '../audit/decorators/audit.decorator';
import { AuditAction, AuditCategory } from '../audit/audit.constants';
import type { User } from '@prisma/client';
import { RegistrationResponseDto, AuthenticationResponseDto } from './dto';
import type { Request, Response } from 'express';
import { setAccessCookie, setRefreshCookie } from './auth-cookies';

@Controller('auth/passkeys')
export class PasskeysController {
  private readonly isProd: boolean;

  constructor(
    private readonly passkeysService: PasskeysService,
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {
    this.isProd = this.configService.get<string>('NODE_ENV') === 'production';
  }

  @UseGuards(JwtAuthGuard)
  @PasskeyExempt()
  @Get('register/options')
  async generateRegistrationOptions(@CurrentUser() user: User) {
    return this.passkeysService.generateRegistrationOptions(user);
  }

  @UseGuards(JwtAuthGuard)
  @PasskeyExempt()
  @Audit({
    action: AuditAction.AUTH_PASSKEY_REGISTERED,
    category: AuditCategory.AUTH,
  })
  @Post('register/verify')
  async verifyRegistration(
    @CurrentUser() user: User,
    @Body() body: RegistrationResponseDto,
    @Req() req: Request,
  ) {
    return this.passkeysService.verifyRegistration(
      user,
      body.response,
      body.name,
      req,
    );
  }

  @Get('login/options')
  async generateAuthenticationOptions() {
    return this.passkeysService.generateAuthenticationOptions();
  }

  @HttpCode(HttpStatus.OK)
  @Audit({
    action: AuditAction.AUTH_LOGIN_SUCCESS,
    category: AuditCategory.AUTH,
    failureAction: AuditAction.AUTH_LOGIN_FAILURE,
  })
  @Post('login/verify')
  async verifyAuthentication(
    @Body() body: AuthenticationResponseDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const user = await this.passkeysService.verifyAuthentication(
      body.response,
      body.sessionId,
      req,
    );
    // Complete login, skipping TOTP MFA since Passkey provides strong authentication
    const result = await this.authService.completeLogin(
      user.id,
      req.headers['user-agent'],
      req.ip,
    );
    const { refreshToken, accessToken, expiresIn, mustChangePassword } = result;
    setRefreshCookie(res, refreshToken, this.isProd, result.refreshExpiresAt);
    setAccessCookie(res, accessToken, expiresIn, this.isProd);
    return {
      expiresIn,
      ...(mustChangePassword !== undefined ? { mustChangePassword } : {}),
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  async listPasskeys(@CurrentUser() user: User) {
    return this.passkeysService.listPasskeys(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Audit({
    action: AuditAction.AUTH_PASSKEY_REMOVED,
    category: AuditCategory.AUTH,
  })
  @Delete(':id')
  async deletePasskey(@CurrentUser() user: User, @Param('id') id: string) {
    return this.passkeysService.deletePasskey(user.id, id);
  }
}
