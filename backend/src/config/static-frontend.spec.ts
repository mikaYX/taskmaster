import express, { type Express } from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { compressResponses, serveFrontend } from './static-frontend';

describe('Interface and answers', () => {
  let client: string;
  let app: Express;

  beforeAll(() => {
    client = mkdtempSync(join(tmpdir(), 'client-'));
    mkdirSync(join(client, 'assets'));
    writeFileSync(join(client, 'index.html'), '<html>taskmaster</html>');
    writeFileSync(join(client, 'sw.js'), '// worker');
    writeFileSync(join(client, 'assets', 'index-abc.js'), 'x'.repeat(20_000));

    app = express();
    app.use(compressResponses());
    app.get('/api/tasks', (_req, res) => {
      res.json({ list: 'x'.repeat(20_000) });
    });
    app.get(['/api/auth/session', '/api/setup/status'], (_req, res) => {
      res.json({ list: 'x'.repeat(20_000) });
    });
    serveFrontend(app as never, client);
  });
  afterAll(() => rmSync(client, { recursive: true, force: true }));

  it('keeps the built files for ever and compresses them', async () => {
    const { headers } = await request(app).get('/assets/index-abc.js');
    expect(headers['cache-control']).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(headers['content-encoding']).toBe('gzip');
  });

  it.each(['/', '/index.html', '/sw.js', '/task-definitions/12'])(
    'asks for %s again each time, so that an update is seen',
    async (path) => {
      const { status, headers } = await request(app).get(path);
      expect(status).toBe(200);
      expect(headers['cache-control']).toBe('no-cache');
    },
  );

  it('does not answer a page to a script that no longer exists', async () => {
    const { status, headers } = await request(app).get('/assets/index-old.js');
    expect(status).toBe(404);
    expect(headers['cache-control']).toBeUndefined();
  });

  it('compresses the data, and not what carries tokens', async () => {
    const encoding = async (path: string) =>
      (await request(app).get(path)).headers['content-encoding'];
    expect(await encoding('/api/tasks')).toBe('gzip');
    expect(await encoding('/api/auth/session')).toBeUndefined();
    expect(await encoding('/API/setup/status')).toBeUndefined();
  });

  it('leaves the addresses of the API and of the files alone', async () => {
    expect((await request(app).get('/api/unknown')).text).not.toContain(
      'taskmaster',
    );
    expect((await request(app).get('/public/unknown')).status).toBe(404);
  });
});
