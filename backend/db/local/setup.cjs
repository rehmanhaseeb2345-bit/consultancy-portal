const { randomBytes } = require('node:crypto');
const { readFileSync, writeFileSync, existsSync } = require('node:fs');
const { isDeepStrictEqual, parseEnv } = require('node:util');
const { resolve } = require('node:path');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { hasExpectedSchema } = require('../../src/db/readiness');

const root = resolve(__dirname, '../..');
const localEnv = resolve(root, '.env');
const targets = ['dev', 'test'];
const roles = ['owner', 'fixture', 'runtime'];
const credentials = ['POSTGRES_PASSWORD', ...targets.flatMap(target =>
  roles.map(role => target.toUpperCase() + '_' + role.toUpperCase() + '_PASSWORD'))];

function compose(...args) {
  execFileSync('docker', ['compose', '--project-name', 'consultancy-portal-local',
    '--env-file', localEnv, '-f', resolve(root, 'compose.yaml'), ...args], {
    cwd: root, stdio: 'inherit',
    env: Object.fromEntries(['PATH', 'HOME', 'DOCKER_CONFIG', 'XDG_RUNTIME_DIR']
      .filter(name => process.env[name]).map(name => [name, process.env[name]])),
  });
}

function config() {
  if (!existsSync(localEnv)) {
    const lines = ['PORTAL_DB_PORT=55432', ...credentials.map(key =>
      key + '=' + randomBytes(32).toString('hex'))];
    writeFileSync(localEnv, lines.join('\n') + '\n', { mode: 0o600, flag: 'wx' });
  }
  const values = parseEnv(readFileSync(localEnv, 'utf8'));
  const used = credentials.map(key => values[key]);
  if (used.some(value => !/^[a-f0-9]{64}$/.test(value ?? '')) ||
      new Set(used).size !== credentials.length ||
      !/^\d+$/.test(values.PORTAL_DB_PORT) ||
      Number(values.PORTAL_DB_PORT) < 1024 || Number(values.PORTAL_DB_PORT) > 65535) {
    throw new Error('Invalid local .env settings');
  }
  return values;
}

function connection(values, target, role, database = 'portal_' + target) {
  const password = values[target.toUpperCase() + '_' + role.toUpperCase() + '_PASSWORD'];
  return 'postgresql://portal_' + target + '_' + role + ':' + password +
    '@127.0.0.1:' + values.PORTAL_DB_PORT + '/' + database;
}

async function using(connectionString, run) {
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000,
    statement_timeout: 5000 });
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.end();
  }
}

async function denied(run) {
  try {
    await run();
  } catch (error) {
    if (error.code === '42501') return;
    throw error;
  }
  throw new Error('Expected a permission denial');
}

async function seedAndVerify(values, target) {
  const owner = connection(values, target, 'owner');
  const fixture = connection(values, target, 'fixture');
  const runtime = connection(values, target, 'runtime');
  const grants = readFileSync(resolve(__dirname, 'fixture-grants.sql'), 'utf8');
  const seed = readFileSync(resolve(root, 'db/seeds/destination-countries.sql'), 'utf8');

  execFileSync(process.execPath, ['db/migrate.cjs'], {
    cwd: root, stdio: 'inherit', env: { MIGRATION_DATABASE_URL: owner },
  });
  // The role identifier comes from the two fixed targets, never from .env.
  await using(owner, db => db.query(grants.replaceAll('fixture_role', 'portal_' + target + '_fixture')));
  await using(fixture, async db => {
    const { rowCount } = await db.query(seed);
    const repeat = await db.query(seed);
    if (repeat.rowCount !== 0) throw new Error('Seed changed rows on its second run');
    await denied(() => db.query('SELECT * FROM portal.client'));
    await denied(() => db.query('DELETE FROM portal.destination_country WHERE false'));
    console.log(target + ' fixture rows changed: ' + rowCount + '. Repeat: 0.');
  });
  await using(runtime, async db => {
    const { rows } = await db.query(
      "SELECT country_name, retired_at IS NULL AS active FROM portal.destination_country " +
      "WHERE country_id BETWEEN '00000000-0000-4000-8000-000000000001' AND " +
      "'00000000-0000-4000-8000-000000000003' ORDER BY country_id");
    const expected = [
      { country_name: 'Testland A', active: true },
      { country_name: 'Testland B', active: true },
      { country_name: 'Retired Testland', active: false },
    ];
    if (!isDeepStrictEqual(rows, expected)) throw new Error('Unexpected country fixtures');
    if (!(await hasExpectedSchema(db))) {
      throw new Error('Unexpected migration history');
    }
    await denied(() => db.query('UPDATE portal.account SET role=role WHERE false'));
    await denied(() => db.query('UPDATE portal.audit_event SET action=action WHERE false'));
    await denied(() => db.query('UPDATE portal.destination_country SET retired_at=now() WHERE false'));
    await denied(() => db.query('SELECT * FROM public.knex_migrations'));
  });
  const otherDatabase = 'portal_' + (target === 'dev' ? 'test' : 'dev');
  for (const role of roles) {
    await denied(() => using(connection(values, target, role, otherDatabase), db => db.query('SELECT 1')));
  }
  console.log(target + ' fixture, runtime and cross-database permissions verified.');
}

async function main() {
  if (process.argv[2] === 'stop') {
    if (existsSync(localEnv)) compose('stop', 'postgres');
    return;
  }
  const values = config();
  compose('up', '-d', '--wait', '--wait-timeout', '60', 'postgres');
  for (const target of targets) await seedAndVerify(values, target);
}

main().catch(error => {
  console.error('Local database setup failed:', error.code || error.message);
  process.exitCode = 1;
});
