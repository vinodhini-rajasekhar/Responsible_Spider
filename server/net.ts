import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface NetworkGuardOptions {
  allowPrivateNetwork?: boolean;
  maxRedirects?: number;
}

function isPrivateIpv4(address: string): boolean {
  const [a, b, c, d] = address.split('.').map((part) => Number(part));
  if ([a, b, c, d].some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIpv6(address: string): boolean {
  const normalized = address.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fe80:')) return true;
  if (/^f[cd]/.test(normalized)) return true;

  const mappedIpv4 = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mappedIpv4 ? isPrivateIpv4(mappedIpv4) : false;
}

export function blockedHostReason(hostname: string): string | null {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return `Blocked private network host: ${hostname}`;

  const family = isIP(host);
  if (family === 4 && isPrivateIpv4(host)) return `Blocked private network address: ${hostname}`;
  if (family === 6 && isPrivateIpv6(host)) return `Blocked private network address: ${hostname}`;
  return null;
}

export async function assertPublicHttpUrl(raw: string | URL, opts: NetworkGuardOptions = {}): Promise<URL> {
  const url = raw instanceof URL ? raw : new URL(raw);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http(s) URLs may be fetched.');
  if (opts.allowPrivateNetwork) return url;

  const literalReason = blockedHostReason(url.hostname);
  if (literalReason) throw new Error(literalReason);

  const records = await lookup(url.hostname, { all: true, verbatim: true });
  for (const record of records) {
    const resolvedReason = blockedHostReason(record.address);
    if (resolvedReason) throw new Error(`Blocked private network DNS target for ${url.hostname}: ${record.address}`);
  }
  return url;
}

export async function guardedFetch(raw: string | URL, init: RequestInit = {}, opts: NetworkGuardOptions = {}): Promise<Response> {
  let url = await assertPublicHttpUrl(raw, opts);
  const maxRedirects = opts.maxRedirects ?? 5;

  for (let redirects = 0; redirects <= maxRedirects; redirects++) {
    const res = await fetch(url, { ...init, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;

    const location = res.headers.get('location');
    if (!location) return res;
    if (redirects === maxRedirects) throw new Error(`Too many redirects while fetching ${url.toString()}`);
    url = await assertPublicHttpUrl(new URL(location, url), opts);
  }

  throw new Error(`Too many redirects while fetching ${url.toString()}`);
}
