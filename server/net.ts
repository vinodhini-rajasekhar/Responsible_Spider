import dns from 'node:dns/promises';
import net from 'node:net';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class UnsafeCrawlTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeCrawlTargetError';
  }
}

export interface PublicUrlOptions {
  allowedPrivateOrigins?: ReadonlySet<string>;
}

export interface PublicFetchOptions extends PublicUrlOptions {
  maxRedirects?: number;
}

function isAllowedPrivateOrigin(url: URL, opts: PublicUrlOptions): boolean {
  return opts.allowedPrivateOrigins?.has(url.origin) ?? false;
}

function ipv4Parts(address: string): number[] | null {
  if (!net.isIPv4(address)) return null;
  return address.split('.').map((part) => Number(part));
}

function isUnsafeIpv4(address: string): boolean {
  const parts = ipv4Parts(address);
  if (!parts) return false;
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

function ipv6Groups(address: string): number[] | null {
  const withoutZone = address.toLowerCase().split('%')[0];
  const sides = withoutZone.split('::');
  if (sides.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const groups: number[] = [];
    for (const part of side.split(':')) {
      if (part.includes('.')) {
        const v4 = ipv4Parts(part);
        if (!v4) return null;
        groups.push((v4[0] << 8) + v4[1], (v4[2] << 8) + v4[3]);
        continue;
      }
      const n = Number.parseInt(part, 16);
      if (!/^[0-9a-f]{1,4}$/.test(part) || n < 0 || n > 0xffff) return null;
      groups.push(n);
    }
    return groups;
  };

  const left = parseSide(sides[0]);
  const right = parseSide(sides[1] ?? '');
  if (!left || !right) return null;
  const missing = 8 - left.length - right.length;
  if (sides.length === 1) return missing === 0 ? left : null;
  if (missing < 0) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isUnsafeIpv6(address: string): boolean {
  const groups = ipv6Groups(address);
  if (!groups) return true;
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (mapped) {
    return isUnsafeIpv4(`${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`);
  }
  return (
    groups.every((group) => group === 0) ||
    (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) ||
    (groups[0] & 0xfe00) === 0xfc00 ||
    (groups[0] & 0xffc0) === 0xfe80 ||
    (groups[0] & 0xff00) === 0xff00
  );
}

function isUnsafeIp(address: string): boolean {
  if (net.isIPv4(address)) return isUnsafeIpv4(address);
  if (net.isIPv6(address)) return isUnsafeIpv6(address);
  return true;
}

async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, '');
  const literalVersion = net.isIP(host);
  const addresses = literalVersion ? [{ address: host }] : await dns.lookup(host, { all: true, verbatim: true });
  const unsafe = addresses.find(({ address }) => isUnsafeIp(address));
  if (unsafe) {
    throw new UnsafeCrawlTargetError(`Crawl target resolves to a private or local address (${unsafe.address}).`);
  }
}

export async function assertPublicHttpUrl(raw: string | URL, opts: PublicUrlOptions = {}): Promise<URL> {
  const url = raw instanceof URL ? new URL(raw.toString()) : new URL(raw);
  url.hash = '';
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeCrawlTargetError('Seed must be an http(s) URL.');
  }
  if (url.username || url.password) {
    throw new UnsafeCrawlTargetError('Seed URL must not include credentials.');
  }
  if (!isAllowedPrivateOrigin(url, opts)) {
    await assertPublicHost(url.hostname);
  }
  return url;
}

export async function fetchPublicHttpUrl(raw: string | URL, init: RequestInit = {}, opts: PublicFetchOptions = {}): Promise<Response> {
  const maxRedirects = opts.maxRedirects ?? 5;
  let url = await assertPublicHttpUrl(raw, opts);
  for (let redirect = 0; ; redirect++) {
    const res = await fetch(url, { ...init, redirect: 'manual' });
    if (!REDIRECT_STATUSES.has(res.status)) return res;
    const location = res.headers.get('location');
    if (!location) return res;
    if (redirect >= maxRedirects) {
      await res.body?.cancel();
      throw new UnsafeCrawlTargetError('Too many redirects while fetching crawl target.');
    }
    const next = new URL(location, url);
    await res.body?.cancel();
    url = await assertPublicHttpUrl(next, opts);
  }
}
