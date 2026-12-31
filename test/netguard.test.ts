import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { assertPublicHttpUrl, guardedFetch } from '../server/netguard.ts';

let server: Server;
let origin: string;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/redirect-to-metadata') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<h1>lab page</h1>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

test('public URL guard rejects loopback crawl targets by default', async () => {
  await assert.rejects(
    assertPublicHttpUrl(new URL('http://127.0.0.1:8080/admin')),
    /private|loopback|link-local|reserved/,
  );
  await assert.rejects(
    assertPublicHttpUrl(new URL('http://[::ffff:127.0.0.1]/admin')),
    /private|loopback|link-local|reserved/,
  );
});

test('local lab origin can still be fetched when explicitly allowed', async () => {
  const res = await guardedFetch(`${origin}/`, {}, { allowOrigins: [origin] });
  assert.equal(res.status, 200);
});

test('redirects from an allowed origin are revalidated before fetching', async () => {
  await assert.rejects(
    guardedFetch(`${origin}/redirect-to-metadata`, {}, { allowOrigins: [origin] }),
    /private|loopback|link-local|reserved/,
  );
});
