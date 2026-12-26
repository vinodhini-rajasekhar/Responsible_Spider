import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { CrawlEvent } from '../shared/types.ts';
import { crawl, pageCache } from '../server/crawler.ts';

const server = createServer((req, res) => {
  if (req.url === '/robots.txt' || req.url === '/ai.txt' || req.url === '/.well-known/tdmrep.json') {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html>
    <title>Contact ana@example.org</title>
    <p>Email ana@example.org or call (919) 555-0142.</p>`);
});

after(() => {
  server.close();
});

async function listen(): Promise<string> {
  if (server.listening) {
    const { port } = server.address() as AddressInfo;
    return `http://127.0.0.1:${port}/`;
  }
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/`;
}

test('crawl emits and caches redacted PII content', async () => {
  const seed = await listen();
  pageCache.clear();
  const events: CrawlEvent[] = [];
  await crawl(
    { seed, maxPages: 1, compare: false, runAgent: false, minDelayMs: 0 },
    (e) => events.push(e),
    new AbortController().signal,
    { model: 'test', simulated: true },
  );

  const page = events.find((e): e is Extract<CrawlEvent, { type: 'page' }> => e.type === 'page')?.report;
  assert.ok(page);
  assert.equal(page.pii.length, 2);
  assert.ok(!page.title.includes('ana@example.org'));
  assert.ok(!page.segments.some((s) => s.text.includes('ana@example.org') || s.text.includes('555-0142')));
  assert.ok(page.segments.some((s) => s.text.includes('[EMAIL REDACTED]')));
  const piiCheck = page.checks.find((c) => c.id === 'pii');
  assert.ok(piiCheck);
  assert.ok(!`${piiCheck.detail} ${piiCheck.evidence ?? ''}`.includes('ana@example.org'));
  assert.ok(!`${piiCheck.detail} ${piiCheck.evidence ?? ''}`.includes('555-0142'));

  const cached = pageCache.get(seed);
  assert.ok(cached);
  assert.ok(!cached.title.includes('ana@example.org'));
  assert.ok(!cached.segments.some((s) => s.text.includes('ana@example.org') || s.text.includes('555-0142')));
});
