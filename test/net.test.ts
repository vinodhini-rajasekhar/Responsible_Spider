import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { crawl } from '../server/crawler.ts';
import { assertPublicHttpUrl, blockedHostReason } from '../server/net.ts';

const servers: ReturnType<typeof createServer>[] = [];

after(() => {
  for (const server of servers) server.close();
});

test('private and local hosts are blocked before fetch', async () => {
  assert.match(blockedHostReason('localhost') ?? '', /private network host/);
  assert.match(blockedHostReason('127.0.0.1') ?? '', /private network address/);
  assert.match(blockedHostReason('10.1.2.3') ?? '', /private network address/);
  assert.match(blockedHostReason('172.20.1.1') ?? '', /private network address/);
  assert.match(blockedHostReason('192.168.1.20') ?? '', /private network address/);
  assert.match(blockedHostReason('::1') ?? '', /private network address/);
  await assert.rejects(assertPublicHttpUrl('http://localhost:8080/private'), /private network host/);
});

test('crawler refuses a loopback seed without contacting it', async () => {
  let hits = 0;
  const server = createServer((_req, res) => {
    hits++;
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>internal</title><h1>secret</h1>');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await assert.rejects(
    crawl(
      { seed: origin, maxPages: 1, compare: false, runAgent: false, minDelayMs: 0 },
      () => undefined,
      new AbortController().signal,
      { model: 'test', simulated: true },
    ),
    /private network address/,
  );
  assert.equal(hits, 0);
});

test('lab crawls may opt into private network access', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>lab</title><h1>Lab page</h1>');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const events: string[] = [];

  await crawl(
    { seed: origin, maxPages: 1, compare: false, runAgent: false, minDelayMs: 0, allowPrivateNetwork: true },
    (event) => events.push(event.type),
    new AbortController().signal,
    { model: 'test', simulated: true },
  );

  assert.deepEqual(events.slice(-1), ['done']);
});
