import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface FetchPolicy {
  allowedPrivateOrigins?: Set<string>;
}

export class BlockedNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedNetworkError';
  }
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIpv6(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  const first = parseInt(v.split(':', 1)[0] || '0', 16);
  // fc00::/7 (unique local), fe80::/10 (link local), ff00::/8 (multicast).
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
}

export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPrivateIpv4(ip);
  if (family === 6) return isPrivateIpv6(ip);
  return false;
}

function hostnameIsLocal(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === 'localhost' || host.endsWith('.localhost');
}

export async function assertFetchAllowed(url: URL, policy: FetchPolicy = {}): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedNetworkError('Only http(s) URLs can be crawled.');
  }
  if (policy.allowedPrivateOrigins?.has(url.origin)) return;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (hostnameIsLocal(host)) {
    throw new BlockedNetworkError(`Refusing to crawl private/local host ${url.hostname}.`);
  }
  if (isPrivateIp(host)) {
    throw new BlockedNetworkError(`Refusing to crawl private/local address ${url.hostname}.`);
  }

  let addresses: LookupAddress[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    // Let fetch surface DNS errors normally; this guard is for resolved private targets.
    return;
  }
  const blocked = addresses.find((addr) => isPrivateIp(addr.address));
  if (blocked) {
    throw new BlockedNetworkError(`Refusing to crawl ${url.hostname}; it resolves to a private/local address.`);
  }
}

export async function fetchWithPolicy(input: string | URL, init: RequestInit = {}, policy: FetchPolicy = {}, redirects = 5): Promise<Response> {
  let url = new URL(input.toString());
  for (let i = 0; ; i++) {
    await assertFetchAllowed(url, policy);
    const res = await fetch(url, { ...init, redirect: 'manual' });
    if (res.status < 300 || res.status > 399) return res;
    const location = res.headers.get('location');
    if (!location) return res;
    if (i >= redirects) throw new BlockedNetworkError('Too many redirects while fetching.');
    url = new URL(location, url);
  }
}
