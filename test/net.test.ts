import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { assertFetchAllowed, fetchWithPolicy } from '../server/net.ts';

test('private crawl targets are rejected unless they are explicitly allowed', async () => {
  await assert.rejects(
    () => assertFetchAllowed(new URL('http://127.0.0.1:5319/')),
    /private\/local address/,
  );
  await assert.doesNotReject(() =>
    assertFetchAllowed(new URL('http://127.0.0.1:5320/'), { allowedPrivateOrigins: new Set(['http://127.0.0.1:5320']) }),
  );
});

test('redirects are checked before following them', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(302, { location: 'http://127.0.0.1:1/internal' });
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await assert.rejects(
      () => fetchWithPolicy(`${origin}/start`, {}, { allowedPrivateOrigins: new Set([origin]) }),
      /private\/local address/,
    );
  } finally {
    server.close();
  }
});
