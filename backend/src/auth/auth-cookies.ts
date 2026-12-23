import type { Request, Response, CookieOptions } from 'express';

export const ACCESS_COOKIE_NAME = 'access_token';
export const REFRESH_COOKIE_NAME = 'refresh_token';

/** Used when the caller does not know the token expiry (SSO ticket exchange). */
const DEFAULT_REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function buildCookieOptions(
  isProd: boolean,
  path: string,
  maxAge: number,
): CookieOptions {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: 'strict',
    path,
    maxAge,
  };
}

export function setAccessCookie(
  res: Response,
  accessToken: string,
  expiresInSeconds: number,
  isProd: boolean,
): void {
  res.cookie(
    ACCESS_COOKIE_NAME,
    accessToken,
    buildCookieOptions(isProd, '/api', expiresInSeconds * 1000),
  );
}

export function setRefreshCookie(
  res: Response,
  refreshToken: string,
  isProd: boolean,
  expiresAt?: Date,
): void {
  // The cookie ends with the token it carries, so the browser never keeps a dead one.
  const maxAge = expiresAt
    ? Math.max(expiresAt.getTime() - Date.now(), 0)
    : DEFAULT_REFRESH_COOKIE_MAX_AGE_MS;
  res.cookie(
    REFRESH_COOKIE_NAME,
    refreshToken,
    buildCookieOptions(isProd, '/api/auth', maxAge),
  );
}

export function clearAccessCookie(res: Response, isProd: boolean): void {
  res.clearCookie(ACCESS_COOKIE_NAME, buildCookieOptions(isProd, '/api', 0));
}

export function clearRefreshCookie(res: Response, isProd: boolean): void {
  res.clearCookie(
    REFRESH_COOKIE_NAME,
    buildCookieOptions(isProd, '/api/auth', 0),
  );
}

/*
 * A sign-in at a provider is tied to the browser that starts it: the state alone could be
 * finished in another person's browser. One cookie per state, so that two tabs do not
 * cancel each other. Lax, because the provider is what sends the browser back; SAML
 * answers with a cross-site POST, which no such cookie follows.
 */
const ssoStateName = (state: string) => `sso_state.${state}`;
const ssoStateOptions = (isProd: boolean): CookieOptions => ({
  ...buildCookieOptions(isProd, '/api/auth', 5 * 60 * 1000),
  sameSite: 'lax',
});

export function setSsoStateCookie(
  res: Response,
  loginUrl: string,
  isProd: boolean,
): void {
  const state = new URL(loginUrl).searchParams.get('state');
  if (state) {
    res.cookie(ssoStateName(state), '1', ssoStateOptions(isProd));
  }
}

/** False when this browser did not start the sign-in the state belongs to. */
export function takeSsoStateCookie(
  req: Request,
  res: Response,
  state: unknown,
  isProd: boolean,
): boolean {
  // Without a state there is nothing to tie: the provider service refuses the return.
  if (typeof state !== 'string' || !state) return true;
  if (!req.cookies?.[ssoStateName(state)]) return false;
  res.clearCookie(ssoStateName(state), ssoStateOptions(isProd));
  return true;
}

export function getAccessTokenFromCookie(req: Request): string | null {
  return req.cookies?.[ACCESS_COOKIE_NAME] ?? null;
}
