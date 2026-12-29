import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { mountPos2 } from '../../src/pos2/routes.js';
import { billChanges } from '../../src/pos2/changes.js';
import { readConfig } from '../../src/config/env.js';

async function fixture(t) {
  let reads = 0;
  const db = {
    pos2Bill: {
      findUnique: async () => {
        reads++;
        return { id: 'bill', status: 'OPEN', items: [] };
      },
    },
    pos2CatalogItem: { findMany: async () => [] },
    pos2KitchenTicket: { findMany: async () => [] },
  };
  const app = express();
  app.use(express.json());
  await mountPos2(app, db, readConfig({}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    db,
    reads: () => reads,
    base: `http://127.0.0.1:${server.address().port}/api/pos2/order`,
  };
}
test('per-table reads stop at 300/min before database access and leave other tables usable', async (t) => {
  const { base, reads } = await fixture(t);
  const token = 'a'.repeat(64);
  for (let i = 0; i < 300; i++) {
    const response = await fetch(`${base}/${token}`);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  const blocked = await fetch(`${base}/${token}`);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('Retry-After')) > 0);
  assert.equal(reads(), 300);
  assert.equal((await fetch(`${base}/${'b'.repeat(64)}`)).status, 200);
});
test('excess simultaneous status streams receive Retry-After instead of another listener', async (t) => {
  const { base, db } = await fixture(t);
  const changes = billChanges(db);
  const listeners = Array.from({ length: 40 }, () => () => {});
  listeners.forEach((listener) => changes.on('bill', listener));
  t.after(() => listeners.forEach((listener) => changes.off('bill', listener)));
  const response = await fetch(`${base}/${'a'.repeat(64)}/events`);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '30');
  assert.equal(changes.listenerCount('bill'), 40);
});
