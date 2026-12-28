import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';
import { assertPublicHttpUrl, fetchPublicHttpUrl, UnsafeCrawlTargetError } from '../server/net.ts';

const servers: http.Server[] = [];

function listen(server: http.Server): Promise<string> {
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

after(async () => {
  await Promise.all(servers.map((server) => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))));
});

test('crawl targets reject loopback hosts by default', async () => {
  await assert.rejects(
    assertPublicHttpUrl('http://127.0.0.1:5320/private'),
    (err) => err instanceof UnsafeCrawlTargetError && /private or local/.test(err.message),
  );
  await assert.rejects(
    assertPublicHttpUrl('http://[0:0:0:0:0:0:0:1]/private'),
    (err) => err instanceof UnsafeCrawlTargetError && /private or local/.test(err.message),
  );
});

test('configured lab origin is the only allowed private origin', async () => {
  const allowed = await assertPublicHttpUrl('http://127.0.0.1:5320/', {
    allowedPrivateOrigins: new Set(['http://127.0.0.1:5320']),
  });
  assert.equal(allowed.origin, 'http://127.0.0.1:5320');
  await assert.rejects(
    assertPublicHttpUrl('http://127.0.0.1:5321/', { allowedPrivateOrigins: new Set(['http://127.0.0.1:5320']) }),
    UnsafeCrawlTargetError,
  );
});

test('redirects are validated before following them', async () => {
  const origin = await listen(http.createServer((_req, res) => {
    res.writeHead(302, { location: 'http://127.0.0.1:9/internal' });
    res.end();
  }));

  await assert.rejects(
    fetchPublicHttpUrl(origin, {}, { allowedPrivateOrigins: new Set([origin]) }),
    (err) => err instanceof UnsafeCrawlTargetError && /private or local/.test(err.message),
  );
});
