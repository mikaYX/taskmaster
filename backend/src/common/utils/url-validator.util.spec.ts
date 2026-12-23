import { validateUrl, isPrivateIp, safeFetch } from './url-validator.util';
import fetch from 'node-fetch';
import * as dns from 'dns';

jest.mock('node-fetch');
jest.mock('dns', () => ({ ...jest.requireActual('dns'), lookup: jest.fn() }));

describe('UrlValidator', () => {
  beforeEach(() => {
    (dns.lookup as unknown as jest.Mock).mockImplementation(((
      hostname: string,
      callback: (error: Error | null, address: string, family: number) => void,
    ) => {
      const address =
        hostname === 'localhost'
          ? '127.0.0.1'
          : hostname === '169.254.169.254'
            ? hostname
            : '203.0.113.10';
      callback(null, address, 4);
    }) as typeof dns.lookup);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('isPrivateIp', () => {
    it('should identify IPv4 loopback', () => {
      expect(isPrivateIp('127.0.0.1')).toBe(true);
      expect(isPrivateIp('127.100.10.1')).toBe(true);
    });

    it('should identify IPv4 private classes', () => {
      expect(isPrivateIp('10.0.0.5')).toBe(true);
      expect(isPrivateIp('192.168.1.100')).toBe(true);
      expect(isPrivateIp('172.16.0.1')).toBe(true);
      expect(isPrivateIp('172.31.255.255')).toBe(true);
    });

    it('should identify AWS/Cloud metadata IP', () => {
      expect(isPrivateIp('169.254.169.254')).toBe(true);
    });

    it('should identify public IPs as not private', () => {
      expect(isPrivateIp('8.8.8.8')).toBe(false);
      expect(isPrivateIp('1.1.1.1')).toBe(false);
      expect(isPrivateIp('172.217.18.238')).toBe(false); // Google
    });

    it('should identify IPv6 localhost', () => {
      expect(isPrivateIp('::1')).toBe(true);
    });
  });

  describe('isPrivateIp, the other reserved ranges', () => {
    it.each([
      '0.1.2.3',
      '100.100.100.200', // shared address space, used by a cloud metadata service
      'fd12:3456::1',
      'fcff::1',
      'febf::1',
      '::ffff:10.0.0.1',
      '::ffff:127.0.0.1',
    ])('refuses %s', (address) => {
      expect(isPrivateIp(address)).toBe(true);
    });

    it.each(['100.128.0.1', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])(
      'allows %s',
      (address) => {
        expect(isPrivateIp(address)).toBe(false);
      },
    );
  });

  describe('validateUrl', () => {
    it('should reject invalid URL strings', async () => {
      await expect(validateUrl('not-a-url')).rejects.toThrow(
        'Invalid URL format',
      );
    });

    it('should reject file:// or ftp:// protocols', async () => {
      await expect(validateUrl('ftp://test.com')).rejects.toThrow(
        'Unsupported protocol',
      );
      await expect(validateUrl('file:///etc/passwd')).rejects.toThrow(
        'Unsupported protocol',
      );
    });

    it('should reject HTTP by default', async () => {
      await expect(validateUrl('http://google.com')).rejects.toThrow(
        'HTTP protocol is not allowed',
      );
    });

    it('should allow HTTP if explicitly enabled', async () => {
      const { parsedUrl } = await validateUrl('http://google.com', {
        allowHttp: true,
      });
      expect(parsedUrl.protocol).toBe('http:');
    });

    it('should reject URLs with embedded credentials', async () => {
      await expect(
        validateUrl('https://admin:password@google.com'),
      ).rejects.toThrow('URL credentials are not allowed');
    });

    it('should reject URLs resolving to localhost', async () => {
      await expect(validateUrl('https://localhost')).rejects.toThrow(
        /private or reserved IP/,
      );
    });

    it('should allow public URLs', async () => {
      const { parsedUrl } = await validateUrl('https://google.com');
      expect(parsedUrl.hostname).toBe('google.com');
    });
  });

  describe('safeFetch', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    function getLookupFromLastFetchCall() {
      const fetchOptions = (fetch as unknown as jest.Mock).mock.calls.at(
        -1,
      )?.[1] as
        | {
            agent?: {
              options?: { lookup?: (...args: unknown[]) => unknown };
              lookup?: (...args: unknown[]) => unknown;
            };
          }
        | undefined;

      return (
        fetchOptions?.agent?.options?.lookup ?? fetchOptions?.agent?.lookup
      );
    }

    it('should execute fetch successfully for an allowed URL', async () => {
      (fetch as unknown as jest.Mock).mockResolvedValueOnce({
        status: 200,
        ok: true,
      });

      const res = await safeFetch('https://google.com');
      expect(res.status).toBe(200);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('should support lookup callbacks requesting all addresses', async () => {
      (fetch as unknown as jest.Mock).mockResolvedValueOnce({
        status: 200,
        ok: true,
      });

      await safeFetch('https://google.com');

      const lookup = getLookupFromLastFetchCall();
      expect(lookup).toBeDefined();

      const addresses = await new Promise<
        Array<{ address: string; family: number }>
      >((resolve, reject) => {
        lookup?.(
          'google.com',
          { all: true },
          (
            err: Error | null,
            result: Array<{ address: string; family: number }>,
          ) => {
            if (err) {
              reject(err);
              return;
            }

            resolve(result);
          },
        );
      });

      expect(addresses).toHaveLength(1);
      expect(addresses[0]?.address).toMatch(/\./);
      expect(addresses[0]?.family).toBe(4);
    });

    it('should timeout if the request takes too long', async () => {
      (fetch as unknown as jest.Mock).mockImplementationOnce(() => {
        return new Promise((resolve, reject) => {
          setTimeout(
            () =>
              reject(
                new DOMException('The operation was aborted', 'AbortError'),
              ),
            200,
          );
        });
      });

      await expect(
        safeFetch('https://google.com', undefined, { timeoutMs: 100 }),
      ).rejects.toThrow('Request timeout after 100ms');
    });

    const answer = (status: number, location?: string) => ({
      status,
      ok: status < 300,
      headers: { get: () => location ?? null },
    });

    it('checks the address a redirect leads to', async () => {
      (fetch as unknown as jest.Mock).mockResolvedValueOnce(
        answer(302, 'https://169.254.169.254/latest/meta-data/'),
      );

      await expect(safeFetch('https://google.com')).rejects.toThrow(
        /private or reserved IP/,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect((fetch as unknown as jest.Mock).mock.calls[0][1]).toMatchObject({
        redirect: 'manual',
      });
    });

    it('follows a redirect the way fetch does', async () => {
      (fetch as unknown as jest.Mock)
        .mockResolvedValueOnce(answer(302, '/moved'))
        .mockResolvedValueOnce(answer(200));

      const res = await safeFetch('https://google.com/old', {
        method: 'POST',
        body: '{}',
        headers: { Authorization: 'token', 'Content-Type': 'application/json' },
      });

      expect(res.status).toBe(200);
      const [url, init] = (fetch as unknown as jest.Mock).mock.calls[1];
      expect(url).toBe('https://google.com/moved');
      expect(init.method).toBe('GET');
      expect(init.body).toBeUndefined();
      expect(init.headers).toEqual({ Authorization: 'token' });
    });

    it('does not take credentials to another host, and keeps the body of a 307', async () => {
      (fetch as unknown as jest.Mock)
        .mockResolvedValueOnce(answer(307, 'https://elsewhere.example/hook'))
        .mockResolvedValueOnce(answer(200));

      await safeFetch('https://google.com/hook', {
        method: 'POST',
        body: '{}',
        headers: { authorization: 'token', Accept: 'application/json' },
      });

      const [, init] = (fetch as unknown as jest.Mock).mock.calls[1];
      expect(init).toMatchObject({ method: 'POST', body: '{}' });
      expect(init.headers).toEqual({ Accept: 'application/json' });
    });

    it('gives up after five redirects', async () => {
      (fetch as unknown as jest.Mock).mockResolvedValue(answer(302, '/again'));

      await expect(safeFetch('https://google.com')).rejects.toThrow(
        'Too many redirects',
      );
      expect(fetch).toHaveBeenCalledTimes(6);
    });

    it('should reject SSRF attempt before calling fetch', async () => {
      await expect(
        safeFetch('https://169.254.169.254/latest/meta-data/'),
      ).rejects.toThrow(/private or reserved IP/);

      expect(fetch).not.toHaveBeenCalled();
    });
  });
});
