const assert = require('node:assert/strict');
const test = require('node:test');
const { loadConfig } = require('../../src/config/env');
const { createPool } = require('../../src/db/pool');

const devUrl = 'postgresql://portal_dev_runtime:synthetic@127.0.0.1:55432/portal_dev';
const testUrl = 'postgresql://portal_test_runtime:synthetic@127.0.0.1:55432/portal_test';

test('loads development defaults and keeps the runtime URL', () => {
  assert.deepEqual(loadConfig({ DATABASE_URL: devUrl }), {
    nodeEnv: 'development',
    host: '127.0.0.1',
    port: 3000,
    databaseUrl: devUrl,
    poolMax: 5,
    logLevel: 'info',
  });
});

test('supports the test runtime and validated overrides', () => {
  const result = loadConfig({
    NODE_ENV: 'test', DATABASE_URL: testUrl, HOST: '::1',
    PORT: '3001', DB_POOL_MAX: '2', LOG_LEVEL: 'silent',
  });
  assert.equal(result.nodeEnv, 'test');
  assert.equal(result.port, 3001);
  assert.equal(result.poolMax, 2);
  assert.equal(result.host, '::1');
  assert.equal(result.logLevel, 'silent');
});

test('rejects bad settings without echoing credentials', () => {
  const invalid = [
    [{ NODE_ENV: 'production' }, /NODE_ENV/],
    [{ NODE_ENV: 'test' }, /DATABASE_URL/],
    [{ DATABASE_URL: '' }, /DATABASE_URL/],
    [{ DATABASE_URL: devUrl.replace('_runtime', '_owner') }, /DATABASE_URL/],
    [{ DATABASE_URL: devUrl.replace('127.0.0.1', 'db.example') }, /DATABASE_URL/],
    [{ DATABASE_URL: devUrl + '?sslmode=disable' }, /DATABASE_URL/],
    [{ DATABASE_URL: devUrl.replace('synthetic', '%xx') }, /DATABASE_URL/],
    [{ HOST: '0.0.0.0' }, /HOST/],
    [{ PORT: '65536' }, /PORT/],
    [{ PORT: '0' }, /PORT/],
    [{ DB_POOL_MAX: '1.5' }, /DB_POOL_MAX/],
    [{ LOG_LEVEL: 'verbose' }, /LOG_LEVEL/],
  ];
  for (const [overrides, expected] of invalid) {
    assert.throws(() => loadConfig({ DATABASE_URL: devUrl, ...overrides }), error => {
      return expected.test(error.message) &&
        !error.message.includes('synthetic') && !error.message.includes('postgresql://');
    });
  }
});

test('creates an empty pool with bounded settings and an idle error listener', async () => {
  let reported;
  const pool = createPool(loadConfig({ DATABASE_URL: devUrl }), error => { reported = error; });
  try {
    assert.equal(pool.totalCount, 0);
    assert.equal(pool.options.max, 5);
    assert.equal(pool.options.connectionTimeoutMillis, 3000);
    assert.equal(pool.options.statement_timeout, 5000);
    assert.equal(pool.options.query_timeout, 6000);
    const error = new Error('Synthetic idle connection failure');
    pool.emit('error', error);
    assert.equal(reported, error);
  } finally {
    await pool.end();
  }
});
