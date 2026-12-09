const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test, before, after } = require('node:test');
const express = require('express');
const { createApp } = require('../../src/app');
const { createApiRouter } = require('../../src/routes/api');

const records = [];
let server;
let origin;

before(async () => {
  const router = express.Router();
  router.get('/probe', (_req, res) => res.json({ ok: true }));
  router.get('/failed-probe', async () => {
    throw new Error('synthetic-secret');
  });
  router.use(createApiRouter({
    async query() {
      throw Object.assign(new Error('synthetic-secret'), { code: '42601' });
    },
  }));

  const app = createApp({ router, log: record => records.push(record) });
  server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
});

test('mounts a router and assigns a fresh request ID', async () => {
  const response = await fetch(origin + '/probe?private=synthetic-secret', {
    headers: { 'X-Request-ID': 'caller-controlled' },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(response.headers.get('x-powered-by'), null);
  const id = response.headers.get('x-request-id');
  assert.match(id, /^[0-9a-f-]{36}$/);
  const record = records.find(entry => entry.requestId === id);
  assert.equal(record.route, '/probe');
  assert.equal(record.method, 'GET');
  assert.equal(record.status, 200);
  assert.ok(record.durationMs >= 0);
  assert.doesNotMatch(JSON.stringify(record), /synthetic-secret/);
});

test('returns consistent 404 responses including HEAD without a body', async () => {
  const response = await fetch(origin + '/missing');
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    error: { code: 'NOT_FOUND', message: 'Route not found' },
    requestId: response.headers.get('x-request-id'),
  });
  const head = await fetch(origin + '/missing', { method: 'HEAD' });
  assert.equal(head.status, 404);
  assert.notEqual(head.headers.get('x-request-id'), response.headers.get('x-request-id'));
  assert.equal(await head.text(), '');
});

test('handles a rejected route safely without logging the thrown message', async () => {
  const response = await fetch(origin + '/failed-probe');
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    requestId: response.headers.get('x-request-id'),
  });
  const failed = records.find(record => record.event === 'request_failed' &&
    record.requestId === response.headers.get('x-request-id'));
  assert.ok(failed);
  assert.doesNotMatch(JSON.stringify(records), /synthetic-secret/);
});

test('health skips PostgreSQL and an unexpected query error remains a safe 500', async () => {
  const health = await fetch(origin + '/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });

  const response = await fetch(origin + '/api/v1/lookups/countries');
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    requestId: response.headers.get('x-request-id'),
  });
  assert.doesNotMatch(JSON.stringify(records), /synthetic-secret/);
});
