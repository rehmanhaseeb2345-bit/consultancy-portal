const path = require('node:path');
const knex = require('knex');

async function migrate() {
  const connection = process.env.MIGRATION_DATABASE_URL;
  if (!connection) throw new Error('MIGRATION_DATABASE_URL is required');
  const url = new URL(connection);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      !['/portal_test', '/portal_dev'].includes(url.pathname) ||
      !url.username || url.search || url.hash) {
    throw new Error('Expected a local portal_dev or portal_test migration URL without options');
  }

  const db = knex({
    client: 'pg',
    connection,
    pool: { min: 0, max: 2 },
    acquireConnectionTimeout: 10000,
    migrations: {
      directory: path.join(__dirname, 'migrations'),
      loadExtensions: ['.cjs'],
      schemaName: 'public',
    },
  });
  try {
    const { rows } = await db.raw(`
      SELECT d.datname AS db_name,
             (r.rolname = session_user AND r.rolname = current_user
              AND r.rolname = (d.datname || '_owner')
              AND NOT r.rolsuper) AS designated_owner,
             EXISTS (
               SELECT FROM pg_roles WHERE rolname = 'portal_runtime'
               AND NOT (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)
               AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = pg_roles.oid)
             ) AS runtime_ready
      FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba
      WHERE d.datname = current_database()
    `);
    const target = rows[0];
    if (target.db_name !== url.pathname.slice(1) || !target.designated_owner) {
      throw new Error('Unexpected migration database or owner');
    }
    if (!target.runtime_ready) {
      throw new Error('Provision the restricted portal_runtime NOLOGIN group before migrating');
    }
    const [, applied] = process.argv[2] === '--baseline-only'
      ? await db.migrate.up({ name: '0001_baseline.cjs' })
      : await db.migrate.latest();
    console.log(JSON.stringify({ applied }));
  } finally {
    await db.destroy();
  }
}

migrate().catch(error => {
  console.error('Migration failed', error.code || error.message);
  process.exitCode = 1;
});
