const { inTransaction } = require('../../db/transaction');
const { conflict, denied } = require('./access');

function bootstrapConfig(env, nodeEnv) {
  if (nodeEnv !== 'development') throw new Error('Owner setup requires local development');
  const subject = env.OWNER_BOOTSTRAP_SUB?.trim();
  const name = env.OWNER_BOOTSTRAP_NAME?.trim();
  const databaseUrl = env.OWNER_BOOTSTRAP_DATABASE_URL;
  const db = new URL(databaseUrl ?? 'invalid:', 'invalid:');
  if (!subject || !name || name.length > 200 || name.includes('\0') ||
      !['postgres:', 'postgresql:'].includes(db.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(db.hostname) ||
      db.pathname !== '/portal_dev' || db.username !== 'portal_dev_owner' ||
      !db.password || db.search || db.hash) {
    throw new Error('Owner setup requires the intended Cognito subject, a display name and the local portal_dev owner login');
  }
  return { subject, name, databaseUrl };
}

async function bootstrapOwner(pool, provider, { subject, name }, token) {
  const claims = await provider.verifyAccessToken(token);
  if (claims.sub !== subject) throw denied();
  const profile = await provider.getUser(token);
  if (profile.sub !== subject || !profile.emailVerified || !await provider.hasTotp(token)) throw denied();

  return inTransaction(pool, async db => {
    const { rows: [permission] } = await db.query(
      `SELECT d.datname = 'portal_dev' AND r.rolname = 'portal_dev_owner'
         AND r.rolname = session_user AND r.rolname = current_user AND NOT r.rolsuper AS operator
       FROM pg_database d JOIN pg_roles r ON r.oid = d.datdba WHERE d.datname = current_database()`);
    if (!permission.operator) throw denied();
    await db.query('LOCK TABLE portal.account IN SHARE ROW EXCLUSIVE MODE');
    const { rows: owners } = await db.query(
      `SELECT account_id, auth_subject, access_state, activated_at FROM portal.account WHERE role = 'owner'`);
    if (owners.length) {
      if (owners.length !== 1 || owners[0].auth_subject !== subject || owners[0].access_state !== 'enabled' ||
          !owners[0].activated_at) throw conflict();
      return { accountId: owners[0].account_id, created: false };
    }
    const { rows: [existing] } = await db.query(
      'SELECT account_id FROM portal.account WHERE auth_subject = $1', [subject]);
    if (existing) throw conflict();
    const { rows: [owner] } = await db.query(
      `WITH time AS (SELECT clock_timestamp() AS at)
       INSERT INTO portal.account (auth_subject, display_name, role, access_state, created_at, activated_at)
       SELECT $1, $2, 'owner', 'enabled', at, at FROM time RETURNING account_id`, [subject, name]);
    await db.query(
      `INSERT INTO portal.audit_event (actor_kind, action, target_kind, target_key, occurred_at)
       VALUES ('system', 'account.bootstrap', 'account', $1, clock_timestamp())`, [owner.account_id]);
    return { accountId: owner.account_id, created: true };
  });
}

module.exports = { bootstrapConfig, bootstrapOwner };
