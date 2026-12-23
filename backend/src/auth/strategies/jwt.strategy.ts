import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { getAccessTokenFromCookie } from '../auth-cookies';

export interface UserSitePayload {
  siteId: number;
  siteName: string;
  siteCode: string;
  isDefault: boolean;
}

export interface JwtPayload {
  id?: number;
  sub: number;
  username: string;
  role: string;
  groups: string[];
  groupIds: number[];
  sites: UserSitePayload[];
  /** Only for GUEST accounts: which screen they are limited to. */
  guestView?: 'DASHBOARD' | 'ANALYTICS';
  /** Set on tokens that are not sessions (e.g. the first step of an MFA login). */
  type?: string;
  iat?: number;
  exp?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(configService: ConfigService) {
    const secret = configService.get<string>('AUTH_SECRET');

    if (!secret) {
      throw new Error('AUTH_SECRET is not defined');
    }

    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) => getAccessTokenFromCookie(req),
      ]),
      ignoreExpiration: false,
      secretOrKey: secret,
    });
  }

  validate(payload: JwtPayload): JwtPayload {
    // Every token is signed with the same secret: only a session token opens the API.
    if (payload.type !== undefined || !payload.role) {
      throw new UnauthorizedException();
    }

    return {
      id: payload.sub,
      sub: payload.sub,
      username: payload.username,
      role: payload.role,
      groups: payload.groups || [],
      groupIds: payload.groupIds || [],
      sites: payload.sites || [],
      guestView: payload.guestView,
    };
  }
}
