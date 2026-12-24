import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { allowedOriginsFor } from '../../src/config/origins.js';
import { readConfig } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';

test('development permits configured localhost and 127.0.0.1 counterparts with the same port', () => {
  const origins = allowedOriginsFor(readConfig({}));
  assert.ok(origins.includes('http://localhost:5174'));
  assert.ok(origins.includes('http://127.0.0.1:5174'));
  assert.ok(!origins.includes('http://127.0.0.1:9999'));
  assert.ok(!origins.includes('null'));
  const custom = allowedOriginsFor(readConfig({ POS2_ORIGIN: 'http://127.0.0.1:5188' }));
  assert.ok(custom.includes('http://localhost:5188'));
  assert.ok(!custom.includes('http://localhost:5174'));
  const production = allowedOriginsFor(
    readConfig({
      NODE_ENV: 'production',
      FRONTEND_ORIGIN: 'https://shop.example',
      POS2_ORIGIN: 'http://localhost:5174',
    }),
  );
  assert.ok(!production.includes('http://127.0.0.1:5174'));
  assert.ok(
    !allowedOriginsFor({ production: false, pos2Origin: 'http://localhost:5174/path' }).includes(
      'http://127.0.0.1:5174',
    ),
  );
});

test('POS2 login from either local hostname reaches authentication; untrusted origins stay blocked', async (t) => {
  let lookups = 0;
  const db = {
    posUser: {
      findUnique: async () => {
        lookups++;
        return null;
      },
    },
  };
  const app = await createApp({ db, config: readConfig({}) });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const origin of ['http://localhost:5174', 'http://127.0.0.1:5174']) {
    const response = await fetch(`${base}/api/pos2/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'origin-test', password: 'not-a-real-password' }),
    });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
  }
  assert.equal(lookups, 2);
  for (const origin of ['http://127.0.0.1:9999', 'https://untrusted.example', 'null']) {
    const response = await fetch(`${base}/api/pos2/login`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  }
  assert.equal(lookups, 2);
});
