const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { createApp } = require('../../src/app');
const { ownerRecovery } = require('../../src/modules/identity/owner-recovery');
const { createHarness } = require('../../src/modules/identity/harness');
const { authenticate } = require('../../src/modules/identity/access');

async function verifyOwnerRecovery(pool) {
  const account = async () => {
    const { rows } = await pool.query("SELECT * FROM portal.account WHERE role='owner'");
    assert.equal(rows.length, 1);
    return rows[0];
  };
  const initial = await account();
  const email = 'fictional-owner@example.test';
  let current = { sub: initial.auth_subject, email, enabled: true, emailVerified: true };
  let mfa = true;
  let forbidden = false;
  let codes = 0;
  let resets = 0;
  let creates = 0;
  let revocations = 0;
  let code;
  const provider = {
    async verifyAccessToken(token) {
      return { sub: token === 'wrong' ? 'unrelated' : current.sub,
        auth_time: token === 'old' ? 1 : Math.ceil(Date.now() / 1000) + 1, exp: Date.now() / 1000 + 300 };
    },
    async getUser() { return current; },
    async getBySubject(sub) { return current?.sub === sub ? current : undefined; },
    async sessionControlsReady() { return !forbidden; },
    async hasTotp() { return mfa; },
    async revokeSessions(sub) {
      assert.equal((await account()).access_state, 'disabled');
      assert.equal(sub, current.sub);
      revocations++;
    },
    async resetTotp(sub) {
      assert.equal(sub, initial.auth_subject);
      assert.equal(revocations, 1);
      resets++;
      mfa = false;
    },
    async createPending({ email, operationId }) {
      assert.equal((await account()).access_state, 'disabled');
      creates++;
      current = { sub: randomUUID(), email, operationId, enabled: true, emailVerified: false };
      mfa = false;
      throw new Error('Simulated response lost');
    },
    async findByEmail() { return [current]; },
  };
  const settings = {
    email, mail: { async sendRecoveryProof(address, value) { assert.equal(address, email); codes++; code = value; } },
    kind: 'lost_device', subject: initial.auth_subject, operatorId: randomUUID(), reference: randomUUID(),
    operationKey: randomBytes(32), userPoolId: 'fictional-pool', clientId: 'fictional-client',
  };
  const recovery = ownerRecovery(pool, provider, settings);
  await assert.rejects(ownerRecovery(pool, provider, { ...settings, subject: 'wrong' }).prepare(), { status: 403 });
  assert.equal((await account()).access_state, 'enabled');
  await Promise.all([recovery.prepare(), recovery.prepare()]);
  assert.equal(resets, 1);
  assert.equal((await recovery.prepare()).stage, 'ready');
  await assert.rejects(recovery.finish(), { status: 403 });
  await assert.rejects(recovery.sendProof('fresh'), { status: 403 });
  mfa = true;
  await assert.rejects(recovery.sendProof('old'), { status: 403 });
  await assert.rejects(recovery.sendProof('wrong'), { status: 401 });
  await assert.rejects(ownerRecovery(pool, provider, { ...settings, operatorId: randomUUID() }).prepare(), { status: 403 });
  assert.equal(codes, 0);

  // Run the isolated browser forms without a real AWS session or inbox.
  const config = { domain: 'https://login.example.test' };
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    config.origin = 'http://127.0.0.1:' + server.address().port;
    const login = {
      async begin() { return { url: config.domain }; },
      async exchange() { return { access_token: 'fresh', claims: () => ({ sub: current.sub }) }; },
    };
    const router = createHarness(config, provider, login, undefined, pool, undefined, recovery);
    server.on('request', createApp({ router }));
    const headers = { Origin: config.origin };
    async function request(path, body) {
      const response = await fetch(config.origin + '/auth' + path, {
        method: body ? 'POST' : 'GET', redirect: 'manual', headers, body: body && new URLSearchParams(body),
      });
      if (response.headers.has('set-cookie')) headers.Cookie = response.headers.getSetCookie().at(-1).split(';')[0];
      return response;
    }
    assert.equal((await request('/sign-in', {})).status, 303);
    assert.equal((await request('/callback?code=test')).status, 303);
    assert.match(await (await request('')).text(), /Verify the owner/);
    assert.equal((await request('/bootstrap', {})).status, 404);
    assert.equal((await request('/me')).status, 404);
    assert.equal((await request('/mailbox', {})).status, 303);
    assert.equal((await request('/mailbox', {})).status, 403);
    assert.equal(codes, 1);
    assert.equal((await request('/prove', { code: 'incorrect' })).status, 403);
    assert.equal((await request('/prove', { code })).status, 200);
    assert.equal((await request('/prove', { code })).status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  assert.equal((await account()).access_state, 'disabled');
  await assert.rejects(recovery.finish(), { status: 403 });
  await pool.query(`INSERT INTO portal.restore_evidence(pool_id,client_id,evidence_id,expires_at)
    VALUES ('fictional-pool','fictional-client',gen_random_uuid(),now()+interval '30 minutes')`);
  forbidden = true;
  await assert.rejects(recovery.finish(), { status: 403 });
  forbidden = false;
  assert.equal((await recovery.finish()).stage, 'complete');
  assert.equal((await recovery.finish()).stage, 'complete');
  assert.equal((await account()).auth_subject, initial.auth_subject);
  await assert.rejects(authenticate(pool, provider, 'Bearer old'), { status: 401 });
  assert.equal((await authenticate(pool, provider, 'Bearer fresh')).role, 'owner');
  console.log('Verified sole-owner lost authenticator, fresh proof, isolated recovery forms and blocked old login');

  const replacement = { ...settings, kind: 'missing_identity', reference: randomUUID() };
  const lost = ownerRecovery(pool, provider, replacement);
  await assert.rejects(lost.prepare(), { status: 403 });
  assert.equal(creates, 0);
  current = undefined;
  await assert.rejects(lost.prepare(), /response lost/);
  assert.equal((await account()).access_state, 'disabled');
  current.operationId = randomUUID();
  await assert.rejects(lost.prepare(), { status: 409 });
  current.operationId = replacement.reference;
  const resumed = ownerRecovery(pool, provider, replacement);
  assert.equal((await resumed.prepare()).stage, 'ready');
  assert.equal(creates, 1);
  mfa = true;
  await assert.rejects(resumed.sendProof('fresh'), { status: 403 });
  current.emailVerified = true;
  await resumed.sendProof('fresh');
  await assert.rejects(resumed.prove('other-session', code), { status: 403 });
  await resumed.prove('fresh', code);
  await pool.query(`ALTER TABLE portal.audit_event ADD CONSTRAINT injected_failure
    CHECK (action <> 'recovery.completed') NOT VALID`);
  await assert.rejects(resumed.finish(), { code: '23514' });
  assert.equal((await account()).auth_subject, initial.auth_subject);
  assert.equal((await account()).access_state, 'disabled');
  await pool.query('ALTER TABLE portal.audit_event DROP CONSTRAINT injected_failure');
  await resumed.finish();
  const formerLogin = {
    async verifyAccessToken() { return { sub: initial.auth_subject, auth_time: 1 }; },
    async getUser() { return { sub: initial.auth_subject, emailVerified: true }; },
  };
  await assert.rejects(authenticate(pool, formerLogin, 'Bearer former'), { status: 403 });
  assert.equal((await authenticate(pool, provider, 'Bearer fresh')).accountId, initial.account_id);
  const final = await account();
  assert.equal(final.account_id, initial.account_id);
  assert.equal(final.auth_subject, current.sub);
  assert.deepEqual(final.activated_at, initial.activated_at);
  assert.equal(final.access_state, 'enabled');
  const { rows } = await pool.query(
    "SELECT action, change_detail FROM portal.audit_event WHERE target_key=$1", [initial.account_id]);
  assert.equal(rows.filter(r => r.action === 'account.bootstrap').length, 1);
  assert.equal(rows.filter(r => r.action === 'recovery.completed').length, 2);
  assert.ok(!JSON.stringify(rows).includes(code) && !JSON.stringify(rows).includes(email));
  console.log('Verified missing owner identity, marker reconciliation, audit rollback and one preserved owner');

  // End the disposable rehearsal in an uncertain state. No second reset may be issued.
  let attempts = 0;
  const uncertain = ownerRecovery(pool, {
    ...provider,
    async resetTotp() { attempts++; throw new Error('uncertain reset'); },
  }, { ...settings, subject: final.auth_subject, reference: randomUUID() });
  await assert.rejects(uncertain.prepare(), /uncertain reset/);
  assert.deepEqual(await uncertain.prepare(), { stage: 'requested', review: true });
  assert.equal(attempts, 1);
  assert.equal((await account()).access_state, 'disabled');
  await assert.rejects(uncertain.finish(), { status: 403 });
  console.log('Verified an uncertain authenticator reset cannot be repeated or restored automatically');
}
module.exports = { verifyOwnerRecovery };
