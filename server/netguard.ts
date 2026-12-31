import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface NetworkGuardOptions {
  allowOrigins?: string[];
  maxRedirects?: number;
}

const DEFAULT_MAX_REDIRECTS = 5;

function ipv4ToNumber(ip: string): number {
  return ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
}

function inIpv4Range(ip: string, base: string, maskBits: number): boolean {
  const mask = maskBits === 0 ? 0 : (0xffffffff << (32 - maskBits)) >>> 0;
  return (ipv4ToNumber(ip) & mask) === (ipv4ToNumber(base) & mask);
}

function isBlockedIpv4(ip: string): boolean {
  return [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ].some(([base, mask]) => inIpv4Range(ip, base as string, mask as number));
}

function isBlockedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  return (
    lower === '::' ||
    lower === '::1' ||
    lower.startsWith('::ffff:') ||
    lower.startsWith('2001:db8:') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80:') ||
    lower.startsWith('ff')
  );
}

function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isBlockedIpv4(ip);
  if (kind === 6) return isBlockedIpv6(ip);
  return true;
}

function allowedOrigins(options: NetworkGuardOptions): Set<string> {
  return new Set((options.allowOrigins ?? []).map((origin) => new URL(origin).origin));
}

export async function assertPublicHttpUrl(url: URL, options: NetworkGuardOptions = {}): Promise<void> {
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http(s) URLs can be crawled.');
  if (allowedOrigins(options).has(url.origin)) return;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) throw new Error('Refusing to crawl localhost URLs.');

  const literalKind = isIP(host);
  const addresses = literalKind ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isBlockedIp(address))) {
    throw new Error('Refusing to crawl private, loopback, link-local, or reserved network addresses.');
  }
}

export async function guardedFetch(input: string | URL, init: RequestInit = {}, options: NetworkGuardOptions = {}): Promise<Response> {
  let url = new URL(input);
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;

  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    await assertPublicHttpUrl(url, options);
    const res = await fetch(url, { ...init, redirect: 'manual' });
    const location = res.headers.get('location');
    if (location && res.status >= 300 && res.status < 400) {
      if (redirects === maxRedirects) throw new Error('Too many redirects while fetching URL.');
      url = new URL(location, url);
      continue;
    }
    return res;
  }

  throw new Error('Too many redirects while fetching URL.');
}
