import { AbortController } from 'abort-controller';
import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import fetch, { RequestInit, Response } from 'node-fetch';

/**
 * Options for URL Validation
 */
export interface UrlValidationOptions {
  /** Allow targeting private IP ranges (RFC 1918, localhost, loopback). Default: false */
  allowPrivateIps?: boolean;
  /** Allow original HTTP scheme (will reject if false). Default: false */
  allowHttp?: boolean;
  /** Timeout in milliseconds for the fetch request. Default: 5000 */
  timeoutMs?: number;
}

const DEFAULT_OPTIONS: UrlValidationOptions = {
  allowPrivateIps: false,
  allowHttp: false,
  timeoutMs: 5000,
};

/** Everything that is not a public address. */
const RESERVED = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], // unspecified
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // shared address space, not reachable from the Internet
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const) {
  RESERVED.addSubnet(address, prefix, 'ipv4');
}
RESERVED.addAddress('::', 'ipv6');
RESERVED.addAddress('::1', 'ipv6');
RESERVED.addSubnet('fc00::', 7, 'ipv6'); // unique local
RESERVED.addSubnet('fe80::', 10, 'ipv6'); // link-local

/**
 * True for a private or reserved IP address, in IPv4, IPv6 or IPv4 written as IPv6.
 */
export function isPrivateIp(ip: string): boolean {
  const family = net.isIP(ip);
  return family !== 0 && RESERVED.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * Wrapper for DNS lookup using Promises
 */
function lookupPromise(hostname: string): Promise<string> {
  return new Promise((resolve, reject) => {
    dns.lookup(hostname, (err, address) => {
      if (err) reject(err);
      else resolve(address);
    });
  });
}

/**
 * Validate an URL against SSRF attacks.
 * 1. Checks protocol (HTTPS enforced by default)
 * 2. Resolves DNS to check real IP address
 * 3. Blocks Private/Internal IPs (by default)
 *
 * @throws Error if validation fails
 * @returns { parsedUrl: URL, ipAddress: string }
 */
export async function validateUrl(
  targetUrl: string,
  options: UrlValidationOptions = DEFAULT_OPTIONS,
): Promise<{ parsedUrl: URL; ipAddress: string }> {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    throw new Error('Invalid URL format');
  }

  // Protocol Check
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error(
      `Unsupported protocol: ${parsedUrl.protocol}. Only http and https are allowed.`,
    );
  }

  if (!opts.allowHttp && parsedUrl.protocol === 'http:') {
    throw new Error('HTTP protocol is not allowed. Use HTTPS.');
  }

  // Prevent credentials in URL (e.g. https://user:pass@host.com)
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error('URL credentials are not allowed');
  }

  // Resolve DNS to get real IP and prevent DNS Rebinding on simple payload
  let address: string;
  try {
    address = await lookupPromise(parsedUrl.hostname);

    // Check against Private IP ranges
    if (!opts.allowPrivateIps && isPrivateIp(address)) {
      throw new Error(
        `URL resolves to a private or reserved IP address (${address}), which is forbidden.`,
      );
    }
  } catch (error: any) {
    if (error.message && error.message.includes('private or reserved IP')) {
      throw error;
    }
    throw new Error(
      `DNS resolution failed for hostname: ${parsedUrl.hostname}`,
    );
  }

  return { parsedUrl, ipAddress: address };
}

/** An agent that connects to the address that was checked, whatever DNS says next. */
function pinnedAgent(url: URL, ipAddress: string): http.Agent {
  const agentOpts = {
    lookup: (_hostname: string, lookupOptions: any, callback?: any) => {
      const lookupCallback =
        typeof lookupOptions === 'function' ? lookupOptions : callback;

      if (!lookupCallback) {
        throw new Error('Missing DNS lookup callback');
      }

      // Force resolution to the IP we already checked (Prevent DNS Rebinding)
      const family = net.isIPv6(ipAddress) ? 6 : 4;

      // Newer Node runtimes may request all resolved addresses.
      if (lookupOptions?.all) {
        lookupCallback(null, [{ address: ipAddress, family }]);
        return;
      }

      lookupCallback(null, ipAddress, family);
    },
  };
  return url.protocol === 'https:'
    ? new https.Agent(agentOpts)
    : new http.Agent(agentOpts);
}

const REDIRECTS = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 5;

/** The request sent to where a redirect leads, with the rules fetch itself applies. */
function redirected(
  init: RequestInit,
  status: number,
  otherOrigin: boolean,
): RequestInit {
  const method = (init.method ?? 'GET').toUpperCase();
  const becomesGet =
    status === 303
      ? method !== 'HEAD'
      : (status === 301 || status === 302) && method === 'POST';
  const dropped = [
    ...(becomesGet ? ['content-type', 'content-length'] : []),
    ...(otherOrigin ? ['authorization', 'cookie'] : []),
  ];
  const headers = Object.fromEntries(
    Object.entries((init.headers ?? {}) as Record<string, string>).filter(
      ([name]) => !dropped.includes(name.toLowerCase()),
    ),
  );
  return {
    ...init,
    headers,
    ...(becomesGet ? { method: 'GET', body: undefined } : {}),
  };
}

/**
 * A safe fetch wrapper that validates the URL against SSRF before execution, again for
 * every redirect, and enforces a request timeout.
 */
export async function safeFetch(
  url: string,
  init?: RequestInit,
  options?: UrlValidationOptions,
): Promise<Response> {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  let target = url;
  let sent: RequestInit = { ...init };
  const controller = new AbortController();
  let timeoutId: NodeJS.Timeout | undefined;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // 1. Validate the URL (DNS lookup & private IP check)
      const { parsedUrl, ipAddress } = await validateUrl(target, opts);
      timeoutId ??= setTimeout(() => controller.abort(), opts.timeoutMs);

      // 2. Node-fetch with the custom pinned agent; redirects come back to us
      const response = await fetch(target, {
        ...sent,
        agent: pinnedAgent(parsedUrl, ipAddress),
        redirect: 'manual',
        signal: controller.signal as any,
      });

      const location = REDIRECTS.includes(response.status)
        ? response.headers.get('location')
        : null;
      if (!location) return response;

      const next = new URL(location, parsedUrl);
      sent = redirected(
        sent,
        response.status,
        next.origin !== parsedUrl.origin,
      );
      target = next.toString();
    }
    throw new Error('Too many redirects');
  } catch (error: any) {
    if (error.name === 'AbortError') {
      throw new Error(`Request timeout after ${opts.timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}
