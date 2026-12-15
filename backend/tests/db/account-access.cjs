const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { createApp } = require('../../src/app');
const { resumeSuspension } = require('../../src/modules/identity/reconciliation');
const { createApiRouter } = require('../../src/routes/api');

async function verifyAccountAccess(pool, auth, fixture) {
  const owner = 'owner-one';
  const staff = 'registrar-one';
  const employee = fixture(2);
  const client = fixture(4);
  const enabled = new Set([staff, 'legacy-client', 'active-client']);
  const operationKey = randomBytes(32);
  const calls = [];
  const messages = [];
  const mail = { async sendActivation(message) { messages.push(message); } };
  const profiles = new Map();
  const stale = new Map();
  let fail = true;
  let safe = false;
  let pause;
  let failAudit = false;
  const provider = {
    ...auth,
    async createPending({ email, operationId }) {
      const sub = randomUUID();
      const user = { sub, username: sub, operationId, email, enabled: true, status: 'CONFIRMED' };
      profiles.set(sub, user);
      enabled.add(sub);
      return user;
    },
    async getBySubject(sub) { return { ...profiles.get(sub), sub, enabled: enabled.has(sub) }; },
    async verifyAccessToken(token) {
      if (stale.has(token)) return { sub: stale.get(token), auth_time: 1, iat: Math.floor(Date.now() / 1000) };
      return auth.verifyAccessToken(token);
    },
    async getUser(token) {
      const sub = stale.get(token) ?? token;
      return { ...profiles.get(sub), sub, emailVerified: true };
    },
    async disableUser(sub) {
      calls.push('disable');
      enabled.delete(sub);
      if (pause) await pause.promise;
      if (fail) throw new Error('lost response');
    },
    async revokeSessions() { calls.push('revoke'); },
    async enableUser(sub) { calls.push('enable'); enabled.add(sub); },
    async sessionControlsReady() { return safe; },
  };
  const database = {
    query: pool.query.bind(pool),
    async connect() {
      const db = await pool.connect();
      return {
        release: db.release.bind(db),
        query(sql, values) {
          if (failAudit && values?.[1] === failAudit) return db.query('SELECT 1/0');
          return db.query(sql, values);
        },
      };
    },
  };
  let server;
  let base;
  async function start(clientId = 'fictional-client') {
    if (server) await new Promise(resolve => server.close(resolve));
    const router = createApiRouter(database, provider, operationKey,
      { mail, origin: 'http://127.0.0.1:3000', userPoolId: 'fictional-pool', clientId });
    server = createServer(createApp({ router })).listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port;
  }
  async function request(path, token = owner, method = 'GET', body, key) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (key) headers['Idempotency-Key'] = key;
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
    const data = await response.json();
    assert.doesNotMatch(JSON.stringify(data), /fingerprint|auth_subject|provider_|@|lost response/);
    return { status: response.status, data, location: response.headers.get('location') };
  }
  const change = (id, state, key = randomUUID(), token = owner) =>
    request('/api/v1/accounts/' + id + '/access', token, 'PATCH', { access_state: state }, key);
  const retry = (path, token) => request(path + '/retry', token, 'POST', {});
  const me = '/api/v1/me';
  await start();
  try {
    await assert.rejects(pool.query('DELETE FROM portal.restore_evidence'), { code: '42501' });
    assert.equal((await change(employee, 'disabled', randomUUID(), null)).status, 401);
    assert.equal((await change(employee, 'disabled', randomUUID(), staff)).status, 403);
    assert.equal((await change(employee, 'disabled', randomUUID(), 'active-client')).status, 403);
    assert.equal((await change(fixture(1), 'disabled')).status, 403);
    assert.equal((await change(employee, 'invalid')).status, 400);
    assert.equal((await change(employee, 'disabled', null)).status, 400);
    stale.set('old-staff', staff);
    assert.equal((await request(me, 'old-staff')).status, 200);
    failAudit = 'account.disabled';
    const key = randomUUID();
    assert.equal((await change(employee, 'disabled', key)).status, 500);
    assert.equal((await request(me, staff)).status, 200);
    assert.equal(calls.length, 0);
    failAudit = false;
    const attempt = await change(employee, 'disabled', key);
    assert.equal(attempt.status, 202);
    assert.equal(attempt.data.access_state, 'disabled');
    assert.equal((await request(me, staff)).status, 403);
    assert.equal((await request(attempt.location, 'registrar-two')).status, 404);
    assert.equal((await retry(attempt.location, 'registrar-two')).status, 403);
    assert.equal((await change(employee, 'enabled')).status, 409);
    assert.equal((await change(client, 'disabled', key)).status, 409);
    fail = false;
    await start('unapproved-client');
    assert.deepEqual((await request(attempt.location)).data, attempt.data);
    const worker = { pool, provider, operationKey, userPoolId: 'fictional-pool' };
    assert.equal((await resumeSuspension(worker)).status, 'complete');
    assert.equal((await resumeSuspension(worker)), undefined);
    assert.equal((await retry(attempt.location)).status, 200);
    assert.equal((await change(employee, 'disabled', key)).status, 200);
    assert.deepEqual(calls, ['disable', 'revoke']);
    const blocked = await change(employee, 'enabled');
    assert.equal(blocked.status, 202);
    assert.equal(blocked.data.status, 'review_required');
    assert.equal(await resumeSuspension(worker), undefined);
    assert.equal(enabled.has(staff), false);
    await start();
    assert.equal((await retry(blocked.location)).status, 202);
    assert.equal(enabled.has(staff), false);
    safe = true;
    failAudit = 'account.enabled';
    assert.equal((await retry(blocked.location)).status, 500);
    assert.equal(enabled.has(staff), false);
    assert.equal((await request(me, staff)).status, 403);
    failAudit = false;
    const restored = await retry(blocked.location);
    assert.equal(restored.status, 200);
    assert.equal(restored.data.access_state, 'enabled');
    assert.equal((await request(me, 'old-staff')).status, 401);
    stale.set('refreshed-staff', staff);
    assert.equal((await request(me, 'refreshed-staff')).status, 401);
    assert.equal((await request(me, staff)).status, 200);
    assert.equal((await change(employee, 'disabled', key)).status, 409);

    const { rows: [invite] } = await pool.query(
      `INSERT INTO portal.account_invitation (invitee_account_id,issued_by_account_id,issued_at,expires_at,proof_digest)
       VALUES ($1,$2,now(),now()+interval '24 hours',$3) RETURNING invitation_id`, [client, fixture(1), randomBytes(32)]);
    const requestKey = randomUUID();
    pause = Promise.withResolvers();
    const first = change(client, 'disabled', requestKey);
    for (let i = 0; i < 100 && enabled.has('legacy-client'); i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(enabled.has('legacy-client'), false);
    const concurrent = await change(client, 'disabled', requestKey);
    assert.equal(concurrent.status, 202);
    assert.equal((await change(client, 'enabled')).status, 409);
    pause.resolve();
    assert.equal((await first).data.operation_id, concurrent.data.operation_id);
    assert.equal((await change(client, 'enabled')).status, 200);
    const { rows: [pending] } = await pool.query(
      `SELECT activated_at, revoked_at IS NOT NULL AS revoked FROM portal.account
       JOIN portal.account_invitation ON invitee_account_id=account_id WHERE invitation_id=$1`, [invite.invitation_id]);
    assert.deepEqual(pending, { activated_at: null, revoked: true });
    const { rows } = await pool.query(
      `SELECT action, count(*)::int AS total FROM portal.audit_event WHERE target_key=$1
       AND action IN ('account.disabled','account.enabled') GROUP BY action ORDER BY action`, [employee]);
    assert.deepEqual(rows, [{ action: 'account.disabled', total: 1 }, { action: 'account.enabled', total: 1 }]);
    await start();
    const staffInvite = await request('/api/v1/staff/invitations', owner, 'POST',
      { display_name: 'Pending Staff', email: 'new-staff@example.test' }, randomUUID());
    assert.equal(staffInvite.status, 201);
    const account = staffInvite.data.account_id;
    const [subject] = profiles.keys();
    const original = '/api/v1/invitations/' + messages[0].invitationId;
    const reissue = () => request(original + '/reissue', owner, 'POST', { resend_welcome: true });
    assert.equal((await reissue()).status, 409);
    assert.equal((await change(account, 'disabled')).status, 200);
    assert.equal((await reissue()).status, 409);
    assert.equal((await change(account, 'enabled')).status, 200);
    assert.equal((await request(original + '/reissue', staff, 'POST', {})).status, 403);
    assert.equal((await request(original + '/resend', owner, 'POST', {})).status, 409);
    assert.equal((await request(original + '/resend', owner, 'POST', {})).status, 409);
    assert.equal((await reissue()).status, 429);
    // Start a fresh limiter window for the simultaneous reissue check.
    await start();
    const replacements = await Promise.all([reissue(), reissue()]);
    assert.deepEqual(replacements.map(r => r.status).sort(), [201, 409]);
    assert.equal(messages.length, 2);
    assert.notEqual(messages[0].secret, messages[1].secret);
    const redeem = (i, token) => request('/api/v1/invitations/' + messages[i].invitationId + '/redeem',
      token, 'POST', { secret: messages[i].secret });
    stale.set('stale-invitee', subject);
    assert.equal((await redeem(1, 'stale-invitee')).status, 401);
    assert.equal((await redeem(0, subject)).status, 403);
    assert.equal((await redeem(1, subject)).status, 200);
    assert.equal((await request(me, subject)).status, 200);
    console.log('Verified stale and refreshed sessions denied and a single fresh invitation after restore');
    console.log('Verified owner access controls, saved retries, conflicting requests, restore evidence and audit rollback');
  } finally {
    pause?.resolve();
    await new Promise(resolve => server.close(resolve));
  }
}

module.exports = { verifyAccountAccess };
