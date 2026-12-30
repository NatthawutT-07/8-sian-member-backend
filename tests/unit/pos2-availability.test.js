import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../../src/app.js';
import { readConfig } from '../../src/config/env.js';
import { errorHandler } from '../../src/middleware/error-handler.js';


test('POS2 health validates database readiness and hides internal errors', async (t) => {
  let failure;
  let queries = 0;
  const db = { $queryRaw: async () => {
    queries++;
    if (failure) throw failure;
    return [];
  } };
  const app = await createApp({ db, config: readConfig({}) });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/pos2/health`;
  let response = await fetch(url);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { pos: 'pos2', status: 'ready' });
  for (const [code, expected] of [
    ['P2021', 'POS2_SCHEMA_NOT_READY'],
    ['P2022', 'POS2_SCHEMA_NOT_READY'],
    ['P1001', 'POS2_DATABASE_UNAVAILABLE'],
    ['P2024', 'POS2_DATABASE_UNAVAILABLE'],
    ['UNKNOWN', 'POS2_UNAVAILABLE'],
  ]) {
    failure = Object.assign(new Error('private database details'), { code });
    response = await fetch(url);
    assert.equal(response.status, 503);
    const data = await response.json();
    assert.equal(data.code, expected);
    assert.equal(data.status, 'unavailable');
    assert.ok(!JSON.stringify(data).includes('private database details'));
  }
  assert.equal(queries, 6);
});

test('staff and admin POS2 database failures return actionable 503 responses', () => {
  for (const path of ['/api/pos2/shift', '/api/pos2/bills?status=OPEN', '/api/admin/pos2/reports']) {
    let status, body;
    const res = { status(value) { status = value; return this; }, json(value) { body = value; } };
    errorHandler({ code: 'P2022', message: 'private details' }, { originalUrl: path }, res);
    assert.equal(status, 503);
    assert.equal(body.code, 'POS2_SCHEMA_NOT_READY');
    assert.ok(!body.message.includes('private details'));
  }
  let status;
  const res = { status(value) { status = value; return this; }, json() {} };
  errorHandler({ code: 'P2022' }, { originalUrl: '/api/pos/bills' }, res);
  assert.equal(status, 500);
});
