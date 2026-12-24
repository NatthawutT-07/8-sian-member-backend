import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../../src/app.js';
import { readConfig } from '../../src/config/env.js';

test('new POS namespaces stay separate and do not expose legacy sales routes', async (t) => {
  // Any database access would fail: the new scaffolds must not use POS1 data.
  const app = await createApp({ db: {}, config: readConfig({}) });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const version of [2, 3]) {
    const origin = `http://localhost:${5172 + version}`;
    const response = await fetch(`${base}/api/pos${version}/status`, {
      headers: { Origin: origin },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.deepEqual(await response.json(), {
      pos: `pos${version}`,
      status: version === 2 ? 'ready' : 'scaffold',
    });
    assert.equal(
      (await fetch(`${base}/api/pos${version}/sales`)).status,
      version === 2 ? 401 : 404,
    );
    assert.equal(
      (
        await fetch(`${base}/api/pos${version}/checkout`, {
          method: 'POST',
          headers: { Origin: origin },
        })
      ).status,
      version === 2 ? 401 : 404,
    );
    assert.equal(
      (
        await fetch(`${base}/api/pos${version}/status`, {
          method: 'POST',
          headers: { Origin: 'https://untrusted.example' },
        })
      ).status,
      403,
    );
  }
  assert.equal((await fetch(`${base}/api/pos/me`)).status, 401);
});
