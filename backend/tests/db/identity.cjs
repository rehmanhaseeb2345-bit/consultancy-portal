const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { authenticate, invalid } = require('../../src/modules/identity/access');
const { readClient } = require('../../src/modules/identity/clients');
const { invitationDigest, resendInvitation, revokeInvitation } = require('../../src/modules/identity/invitations');
const { createProvisioner } = require('../../src/modules/identity/provisioning');

const fixture = n => '00000000-0000-0000-0000-' + n.toString(16).padStart(12, '0');

async function checkTarget(pool) {
  const target = process.env.IDENTITY_TEST_CONTAINER;
  const { rows: [session] } = await pool.query(
    `SELECT current_user AS login, current_database() AS database,
            current_setting('portal.verifier_container', true) AS marker`);
  assert.match(target ?? '', /^[0-9a-f]{64}$/);
  assert.deepEqual(session, { login: 'portal_test_runtime', database: 'portal_test', marker: target });
}

async function recoverAfterRestart(pool) {
  const { user, identity, request, key } = JSON.parse(readFileSync(0, 'utf8'));
  let searches = 0;
  const provider = {
    async createPending() { throw new Error('Recovery must not create a second provider account'); },
    async findByEmail(email) { return ++searches > 1 && email === user.email ? [user] : []; },
    async getBySubject(sub) { return sub === user.sub ? user : undefined; },
  };
  const messages = [];
  const mail = { async sendActivation(message) { messages.push(message); } };
  const provision = createProvisioner({ pool, provider, mail, operationKey: Buffer.from(key, 'hex') });
  const result = await provision(identity, request);
  process.stdout.write(JSON.stringify({ result, messages, searches }));
}

async function verify(pool) {
  const users = new Map();
  const mail = [];
  let loseResponse = false;
  let foreignMarker = false;
  let createCalls = 0;
  const provider = {
    async verifyAccessToken(token) {
      if (token === 'invalid') throw invalid();
      return { sub: token };
    },
    async getUser(token) {
      if (token === 'outage') throw new Error('Provider outage');
      return { sub: token === 'mismatch' ? 'owner-one' : token, emailVerified: token !== 'legacy-client' };
    },
    async getBySubject(sub) {
      return users.get(sub);
    },
    async findByEmail(email) {
      return [...users.values()].filter(user => user.email === email);
    },
    async createPending({ email, operationId }) {
      createCalls += 1;
      const sub = randomUUID();
      const user = { sub, username: sub, email, operationId: foreignMarker ? randomUUID() : operationId };
      users.set(sub, user);
      if (loseResponse) throw new Error('Lost response after provider persisted the user');
      return user;
    },
  };
  const mailer = { async sendActivation(message) { mail.push(message); } };
  const options = { pool, provider, mail: mailer, operationKey: randomBytes(32) };
  const provision = createProvisioner(options);

  const owner = await authenticate(pool, provider, 'Bearer owner-one');
  const employee = await authenticate(pool, provider, 'Bearer registrar-one');
  const other = await authenticate(pool, provider, 'Bearer registrar-two');
  const client = await authenticate(pool, provider, 'Bearer active-client');
  assert.equal((await authenticate(pool, provider, 'Bearer legacy-client', true)).emailVerified, false);
  await assert.rejects(authenticate(pool, provider, 'Bearer legacy-client'), { status: 403 });
  await assert.rejects(authenticate(pool, provider, 'Bearer invalid'), { status: 401 });
  await assert.rejects(authenticate(pool, provider, 'Bearer mismatch'), { status: 401 });
  await assert.rejects(authenticate(pool, provider, 'Bearer outage'), { status: 503 });
  assert.equal((await readClient(pool, employee, fixture(12))).client_reference, 'fixture-12');
  assert.equal((await readClient(pool, client, fixture(13))).client_reference, 'fixture-13');
  await assert.rejects(readClient(pool, client, fixture(12)), { status: 404 });
  await assert.rejects(readClient(pool, other, fixture(12)), { status: 404 });
  await pool.query("UPDATE portal.account SET access_state='disabled' WHERE account_id=$1", [fixture(3)]);
  await assert.rejects(authenticate(pool, provider, 'Bearer registrar-two'), { status: 403 });
  await assert.rejects(readClient(pool, other, fixture(14)), { status: 403 });
  await pool.query("UPDATE portal.account SET access_state='enabled' WHERE account_id=$1", [fixture(3)]);

  const request = { clientId: fixture(12), email: ' Test-client@Example.test ', requestKey: randomUUID() };
  const staff = { requestKey: randomUUID(), email: 'staff@example.test', displayName: 'New Staff' };
  const count = async () => (await pool.query(
    `SELECT (SELECT count(*) FROM portal.audit_event) AS audit,
            (SELECT count(*) FROM portal.identity_operation) AS operations,
            (SELECT count(*) FROM portal.account_invitation) AS invitations`)).rows[0];
  const before = await count();
  await assert.rejects(provision(other, request), { status: 404 });
  await assert.rejects(provision(employee, staff), { status: 403 });
  await assert.rejects(provision(client, request), { status: 403 });
  assert.deepEqual(await count(), before);
  assert.equal(createCalls, 0);
  assert.equal(mail.length, 0);

  loseResponse = true;
  assert.equal((await provision(employee, request)).status, 'pending');
  assert.equal((await pool.query('SELECT account_id FROM portal.client WHERE client_id=$1',
    [fixture(12)])).rows[0].account_id, null);
  await assert.rejects(provision(employee, { ...request, email: 'other@example.test' }), { status: 409 });
  await assert.rejects(provision(owner, { ...request, requestKey: randomUUID() }), { status: 409 });
  loseResponse = false;
  const [user] = users.values();
  const restart = JSON.parse(execFileSync(process.execPath, [__filename, '--recover'], {
    encoding: 'utf8',
    input: JSON.stringify({ user, identity: employee, request, key: options.operationKey.toString('hex') }),
  }));
  assert.equal(restart.searches, 2);
  const recovered = { ...restart.result, expires_at: new Date(restart.result.expires_at) };
  mail.push(...restart.messages);
  assert.equal(recovered.status, 'complete');
  assert.equal(recovered.delivery, 'accepted');
  assert.equal(createCalls, 1);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].email, 'test-client@example.test');
  assert.equal('secret' in recovered, false);
  assert.deepEqual(await provision(employee, request), recovered);
  const { rows: [stored] } = await pool.query(
    `SELECT i.proof_digest, a.activated_at, e.target_key
     FROM portal.client c JOIN portal.account a ON c.account_id = a.account_id
     JOIN portal.account_invitation i ON i.invitee_account_id = a.account_id
     JOIN portal.audit_event e ON e.target_key = i.invitation_id::text AND e.action = 'invitation.issued'
     WHERE c.client_id = $1`, [fixture(12)]);
  assert.deepEqual(stored, { proof_digest: invitationDigest(recovered.invitation_id, mail[0].email, mail[0].secret),
    activated_at: null, target_key: recovered.invitation_id });
  assert.equal((await pool.query(
    `SELECT count(*)::int AS total FROM portal.audit_event WHERE action='invitation.issued' AND target_key=$1`,
    [recovered.invitation_id])).rows[0].total, 1);

  const issued = await provision(owner, staff);
  const after = await count();
  await assert.rejects(resendInvitation(pool, provider, mailer, other, recovered.invitation_id), { status: 404 });
  await assert.rejects(revokeInvitation(pool, employee, issued.invitation_id), { status: 403 });
  await assert.rejects(revokeInvitation(pool, client, recovered.invitation_id), { status: 403 });
  assert.deepEqual(await count(), after);
  const replacement = await resendInvitation(pool, provider, mailer, employee, recovered.invitation_id);
  assert.notEqual(replacement.invitation_id, recovered.invitation_id);
  assert.notEqual(mail[0].secret, mail[2].secret);
  assert.equal((await revokeInvitation(pool, owner, replacement.invitation_id)).revoked, true);
  const revoked = await count();
  await revokeInvitation(pool, owner, replacement.invitation_id);
  assert.deepEqual(await count(), revoked);
  const staffReplacement = await resendInvitation(pool, provider, mailer, owner, issued.invitation_id);
  await revokeInvitation(pool, owner, staffReplacement.invitation_id);

  foreignMarker = true;
  loseResponse = true;
  const ambiguous = { requestKey: randomUUID(), email: 'other@example.test', clientId: fixture(14) };
  assert.equal((await provision(owner, ambiguous)).status, 'pending');
  assert.equal((await createProvisioner(options)(owner, ambiguous)).status, 'review_required');
  assert.equal((await pool.query('SELECT account_id FROM portal.client WHERE client_id=$1',
    [fixture(14)])).rows[0].account_id, null);
  assert.equal(mail.length, 4);

  const permissionDenied = sql => assert.rejects(pool.query(sql), { code: '42501' });
  for (const sql of [
    'UPDATE portal.account SET role = role WHERE false',
    'UPDATE portal.account SET auth_subject = auth_subject WHERE false',
    'UPDATE portal.client SET client_reference = client_reference WHERE false',
    'UPDATE portal.account_invitation SET proof_digest = NULL WHERE false',
    'UPDATE portal.identity_operation SET request_fingerprint = request_fingerprint WHERE false',
    'UPDATE portal.audit_event SET action = action WHERE false',
    'DELETE FROM portal.audit_event WHERE false',
    'TRUNCATE portal.audit_event',
    'CREATE TABLE portal.runtime_denied (id int)',
    'SELECT id FROM public.knex_migrations',
  ]) await permissionDenied(sql);
  await assert.rejects(pool.query(
    `UPDATE portal.account_invitation SET redeemed_at=issued_at, revoked_at=NULL WHERE invitation_id=$1`,
    [fixture(21)]), { code: '23514', constraint: 'guard_invitation_history' });
  await assert.rejects(pool.query('UPDATE portal.client SET account_id=$1 WHERE client_id=$2',
    [fixture(1), fixture(14)]), { code: '23514', constraint: 'check_client_account' });

  const insert = digest => pool.query(
    `INSERT INTO portal.account_invitation (invitee_account_id,issued_by_account_id,issued_at,expires_at,proof_digest)
     VALUES ($1,$2,now(),now() + interval '24 hours',$3)`, [issued.account_id, fixture(1), digest]);
  await assert.rejects(insert(null), { code: '23514', constraint: 'guard_invitation_history' });
  await assert.rejects(insert(randomBytes(31)), { code: '23514', constraint: 'ck_invitation_proof_length' });
  await assert.rejects(insert(stored.proof_digest), { code: '23505', constraint: 'uq_invitation_proof' });
  await insert(randomBytes(32));
  await assert.rejects(insert(randomBytes(32)), { code: '23505', constraint: 'uq_open_invitation' });

  console.log('Verified identity access, invitation scope, lost-response recovery, proof and runtime grants');
}

const pool = new Pool({ connectionString: process.env.IDENTITY_TEST_DATABASE_URL,
  connectionTimeoutMillis: 3000, statement_timeout: 5000 });
checkTarget(pool).then(() => process.argv[2] === '--recover' ? recoverAfterRestart(pool) : verify(pool)).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => pool.end());
