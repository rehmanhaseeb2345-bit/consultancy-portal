const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { Pool } = require('pg');
const { createApp } = require('../../src/app');
const { createApiRouter } = require('../../src/routes/api');
const { authenticate, invalid } = require('../../src/modules/identity/access');
const { readClient } = require('../../src/modules/identity/clients');
const { invitationDigest, resendInvitation, revokeInvitation } = require('../../src/modules/identity/invitations');
const { createProvisioner } = require('../../src/modules/identity/provisioning');
const { verifyInvitations } = require('./invitations.cjs');
const { bootstrapOwner } = require('../../src/modules/identity/bootstrap');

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

async function verifyClientRegistration(pool, provider) {
  let auditFailure = false;
  const registrationPool = {
    query: pool.query.bind(pool),
    async connect() {
      const db = await pool.connect();
      return {
        query(statement, values) {
          if (auditFailure && statement.includes('INSERT INTO portal.audit_event')) return db.query('SELECT 1/0');
          return db.query(statement, values);
        },
        release: db.release.bind(db),
      };
    },
  };
  const operationKey = randomBytes(32);
  const server = createServer(createApp({ router: createApiRouter(registrationPool, provider, operationKey) }))
    .listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/v1/clients';
    const details = { full_name: ' Fictional Client ', contact_phone: '+44 (20) 7946 0958' };
    const key = randomUUID();
    const post = (token, input, requestKey = key) => fetch(endpoint, {
      method: 'POST', body: JSON.stringify(input), headers: {
        'Content-Type': 'application/json', 'Idempotency-Key': requestKey,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    });
    const get = (token, id) => fetch(endpoint + '/' + id, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal((await post(null, details)).status, 401);
    assert.equal((await post('active-client', details)).status, 403);
    assert.equal((await post('owner-one', { ...details, account_id: fixture(1) })).status, 400);
    assert.equal((await post('owner-one', { ...details, contact_phone: '020 7946 0958' })).status, 400);
    assert.equal((await post('owner-one', { ...details, contact_email: 'bad-email' })).status, 400);
    assert.equal((await post('owner-one', details, 'invalid-key')).status, 400);

    const owner = await post('owner-one', details);
    assert.equal(owner.status, 201);
    const first = await owner.json();
    assert.equal(owner.headers.get('location'), '/api/v1/clients/' + first.client_id);
    assert.equal(first.full_name, 'Fictional Client');
    assert.equal(first.contact_phone, '+442079460958');
    assert.equal(first.contact_email, null);
    assert.equal(first.has_login, false);
    assert.match(first.client_reference, /^CL-[A-F0-9]{12}$/);
    assert.equal((await post('owner-one', { ...details, full_name: 'Different Name' })).status, 409);

    const withEmail = { ...details, contact_email: ' PERSON@EXAMPLE.TEST ', preferred_language: ' en ' };
    const concurrent = await Promise.all([post('registrar-one', withEmail), post('registrar-one', withEmail)]);
    assert.ok(concurrent.every(response => response.status === 201));
    const [second, replayed] = await Promise.all(concurrent.map(response => response.json()));
    assert.deepEqual(replayed, second);
    assert.equal(second.contact_email, 'person@example.test');
    assert.equal(second.preferred_language, 'en');
    assert.notEqual(first.client_reference, second.client_reference);
    assert.notEqual(first.client_id, second.client_id);
    assert.equal((await get('owner-one', second.client_id)).status, 200);
    assert.equal((await get('registrar-one', second.client_id)).status, 200);
    assert.equal((await get('registrar-two', second.client_id)).status, 404);
    const ownRecord = await get('active-client', 'me');
    assert.equal(ownRecord.status, 200);
    assert.equal((await ownRecord.json()).client_id, fixture(13));
    assert.equal((await get('registrar-one', 'me')).status, 403);
    assert.equal((await get('active-client', 'me?client_id=' + second.client_id)).status, 400);
    assert.equal((await get('active-client', fixture(13))).status, 200);
    assert.equal((await get('active-client', second.client_id)).status, 404);

    const registrations = async () => (await pool.query(`
      SELECT (SELECT count(*)::int FROM portal.client_registration_request) AS requests,
             (SELECT count(*)::int FROM portal.client WHERE full_name = 'Fictional Client') AS clients,
             (SELECT count(*)::int FROM portal.audit_event WHERE action = 'client.registered') AS audits
    `)).rows[0];
    assert.deepEqual(await registrations(), { requests: 2, clients: 2, audits: 2 });
    const { rows: [stored] } = await pool.query(
      `SELECT c.account_id, c.registered_by_account_id, e.actor_account_id, e.change_detail
       FROM portal.client c JOIN portal.audit_event e ON e.target_key = c.client_id::text
       WHERE c.client_id = $1 AND e.action = 'client.registered'`, [second.client_id]);
    assert.deepEqual(stored, { account_id: null, registered_by_account_id: fixture(2), actor_account_id: fixture(2),
      change_detail: null });

    const failedKey = randomUUID();
    auditFailure = true;
    assert.equal((await post('owner-one', details, failedKey)).status, 500);
    assert.deepEqual(await registrations(), { requests: 2, clients: 2, audits: 2 });
    auditFailure = false;
    assert.equal((await post('owner-one', details, failedKey)).status, 201);
    assert.deepEqual(await registrations(), { requests: 3, clients: 3, audits: 3 });
    await assert.rejects(pool.query('DELETE FROM portal.client_registration_request WHERE false'), { code: '42501' });
    console.log('Verified client registration, concurrent replay, staff scope and rollback after audit failure');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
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
      return { sub: token, auth_time: Math.ceil(Date.now() / 1000) };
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

  await verifyClientRegistration(pool, provider);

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
  const replacement = await resendInvitation(pool, provider, mailer, employee, recovered.invitation_id, { operationKey: options.operationKey });
  assert.notEqual(replacement.invitation_id, recovered.invitation_id);
  assert.notEqual(mail[0].secret, mail[2].secret);
  assert.equal((await revokeInvitation(pool, owner, replacement.invitation_id)).revoked, true);
  const revoked = await count();
  await revokeInvitation(pool, owner, replacement.invitation_id);
  assert.deepEqual(await count(), revoked);
  const staffReplacement = await resendInvitation(pool, provider, mailer, owner, issued.invitation_id, { operationKey: options.operationKey });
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
    "UPDATE portal.account SET access_state='disabled' WHERE role='owner'",
    'SELECT * FROM portal.owner_recovery',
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

  await verifyInvitations(pool, provider);
  await require('./account-access.cjs').verifyAccountAccess(pool, provider, fixture);
  console.log('Verified identity access, invitation scope, lost-response recovery, proof and runtime grants');
}

async function verifyOwnerBootstrap() {
  const operator = new Pool({ connectionString: process.env.IDENTITY_OWNER_TEST_DATABASE_URL,
    connectionTimeoutMillis: 3000, statement_timeout: 5000 });
  try {
    const { rows: [session] } = await operator.query(
      `SELECT current_user AS login, current_database() AS database,
              current_setting('portal.verifier_container', true) AS marker`);
    assert.deepEqual(session, { login: 'portal_dev_owner', database: 'portal_dev',
      marker: process.env.IDENTITY_TEST_CONTAINER });
    const provider = {
      async verifyAccessToken(sub) { return { sub }; },
      async getUser(sub) { return { sub, emailVerified: true }; },
      async hasTotp(sub) { return sub !== 'missing-totp'; },
    };
    const settings = { subject: 'bootstrap-owner', name: 'Fictional owner' };
    await assert.rejects(bootstrapOwner(operator, provider, settings, 'other-subject'), { status: 403 });
    await assert.rejects(bootstrapOwner(operator, provider, { ...settings, subject: 'missing-totp' }, 'missing-totp'),
      { status: 403 });
    const results = await Promise.all([
      bootstrapOwner(operator, provider, settings, settings.subject),
      bootstrapOwner(operator, provider, settings, settings.subject),
    ]);
    assert.equal(results[0].accountId, results[1].accountId);
    assert.equal(results.filter(result => result.created).length, 1);
    await assert.rejects(bootstrapOwner(operator, provider, { ...settings, subject: 'other-subject' }, 'other-subject'),
      { status: 409 });
    const { rows: [counts] } = await operator.query(
      `SELECT (SELECT count(*)::int FROM portal.account WHERE role='owner' AND activated_at IS NOT NULL) AS owners,
              (SELECT count(*)::int FROM portal.audit_event WHERE action='account.bootstrap') AS events`);
    assert.deepEqual(counts, { owners: 1, events: 1 });
    console.log('Verified one active owner, one audit entry and safe concurrent retries');
    await require('./owner-recovery.cjs').verifyOwnerRecovery(operator);
  } finally {
    await operator.end();
  }
}

const pool = new Pool({ connectionString: process.env.IDENTITY_TEST_DATABASE_URL,
  connectionTimeoutMillis: 3000, statement_timeout: 5000 });
checkTarget(pool).then(async () => {
  if (process.argv[2] === '--recover') return recoverAfterRestart(pool);
  await verify(pool);
  await verifyOwnerBootstrap();
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => pool.end());
