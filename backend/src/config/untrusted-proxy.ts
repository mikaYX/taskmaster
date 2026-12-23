import type { NextFunction, Request, Response } from 'express';

/**
 * Says once, in the log, that requests carry `X-Forwarded-For` from an address
 * `TRUST_PROXY` does not cover. The header is then ignored: behind a reverse
 * proxy, every user would share the address of the proxy, and its limits.
 */
export function warnAboutUntrustedProxy(warn: (message: string) => void) {
  let warned = false;
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (
      !warned &&
      req.headers['x-forwarded-for'] &&
      req.ip === req.socket.remoteAddress
    ) {
      warned = true;
      warn(
        `Requests arrive through a proxy (${req.socket.remoteAddress}) that TRUST_PROXY does not cover: ` +
          'sign-in limits and the audit log see its address for everyone. Behind one reverse proxy, set TRUST_PROXY=1.',
      );
    }
    next();
  };
}
