import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { existsSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Compresses the answers, five times smaller for a board. Those of `/api/auth` and
 * `/api/setup` are left alone: they carry tokens, and are small anyway.
 */
export function compressResponses() {
  return compression({
    filter: (req, res) =>
      !/^\/api\/(auth|setup)(\/|$)/i.test(req.path) &&
      compression.filter(req, res),
  });
}

/** Built files whose name changes with their content; the others are asked for again. */
function setCacheHeaders(clientPath: string) {
  return (res: Response, file: string) => {
    const [folder] = relative(clientPath, file).split(sep);
    res.setHeader(
      'Cache-Control',
      folder === 'assets' ? 'public, max-age=31536000, immutable' : 'no-cache',
    );
  };
}

/** Serves the built interface, when it is there, on every address the API does not use. */
export function serveFrontend(
  app: Pick<NestExpressApplication, 'use'>,
  clientPath: string,
): void {
  const index = join(clientPath, 'index.html');
  if (!existsSync(index)) return;

  app.use(
    express.static(clientPath, { setHeaders: setCacheHeaders(clientPath) }),
  );
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.method !== 'GET' ||
      req.path.startsWith('/api') ||
      req.path.startsWith('/public')
    ) {
      return next();
    }
    // A file of the previous version: the page is not an answer to a script.
    if (req.path.startsWith('/assets/')) return res.sendStatus(404);
    return res.sendFile(index, {
      headers: { 'Cache-Control': 'no-cache' },
    });
  });
}
