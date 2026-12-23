import type { ServerResponse } from 'http';

/**
 * Headers of the files served under `/public`: images sent by users. The browser
 * must not guess another type, nor run anything if one is opened on its own.
 */
export function setPublicFileHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  );
}
