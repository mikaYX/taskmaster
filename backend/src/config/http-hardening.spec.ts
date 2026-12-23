import express from 'express';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { setPublicFileHeaders } from './public-files';
import { warnAboutUntrustedProxy } from './untrusted-proxy';

describe('files served under /public', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tm-public-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('are never interpreted as anything but what they are', async () => {
    writeFileSync(join(dir, 'old-upload.html'), '<script>alert(1)</script>');
    const app = express();
    app.use(
      '/public',
      express.static(dir, { setHeaders: setPublicFileHeaders }),
    );
    const res = await request(app).get('/public/old-upload.html').expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(res.headers['content-security-policy']).toContain(
      "default-src 'none'",
    );
  });
});

describe('warnAboutUntrustedProxy', () => {
  const build = (trustProxy: unknown) => {
    const warn = jest.fn();
    const app = express();
    app.set('trust proxy', trustProxy);
    app.use(warnAboutUntrustedProxy(warn));
    app.get('/', (_req, res) => void res.end());
    const call = (headers = {}) => request(app).get('/').set(headers);
    return { warn, call };
  };

  it('warns once when the proxy is not trusted', async () => {
    const { warn, call } = build(false);
    await call({ 'X-Forwarded-For': '203.0.113.9' });
    await call({ 'X-Forwarded-For': '203.0.113.10' });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('TRUST_PROXY');
  });

  it('stays silent when it is trusted, or when there is none', async () => {
    const trusted = build(1);
    await trusted.call({ 'X-Forwarded-For': '203.0.113.9' });
    expect(trusted.warn).not.toHaveBeenCalled();
    const direct = build(false);
    await direct.call();
    expect(direct.warn).not.toHaveBeenCalled();
  });
});
