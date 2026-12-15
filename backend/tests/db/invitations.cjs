const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { createApp } = require('../../src/app');
const { createApiRouter } = require('../../src/routes/api');
const { denied } = require('../../src/modules/identity/access');

async function verifyInvitations(pool, authentication) {
  const users = new Map();
  const messages = [];
  const logs = [];
  let failDelivery = true;
  let failWelcome = false;
  let failAudit = false;
  let calls = 0;
  let welcomes = 0;
  const provider = {
    ...authentication,
    async createPending({ email, operationId }) {
      calls++;
      if (email === 'duplicate@example.test') throw Object.assign(new Error(), { name: 'UsernameExistsException' });
      const sub = randomUUID();
      const user = { email, operationId, username: sub, sub, status: 'FORCE_CHANGE_PASSWORD', enabled: true };
      users.set(sub, user);
      if (email === 'lost@example.test') throw new Error('Uncertain response');
      return user;
    },
    async findByEmail(email) { return [...users.values()].filter(user => user.email === email); },
    async getBySubject(sub) { return users.get(sub); },
    async resendWelcome(username) {
      assert.equal(users.get(username).status, 'FORCE_CHANGE_PASSWORD');
      welcomes++;
      if (failWelcome) throw new Error('Uncertain welcome');
    },
  };
  const mail = {
    checkRecipient(email) { if (!email.endsWith('@example.test')) throw denied(); },
    async sendActivation(message) {
      const row = await pool.query('SELECT 1 FROM portal.account_invitation WHERE invitation_id=$1', [message.invitationId]);
      assert.equal(row.rowCount, 1);
      messages.push(message);
      if (failDelivery) throw new Error('Simulated mail failure');
    },
  };
  const database = {
    query: pool.query.bind(pool),
    async connect() {
      const db = await pool.connect();
      return {
        release: db.release.bind(db),
        query(sql, values) {
          if (failAudit && sql.includes('INSERT INTO portal.audit_event')) return db.query('SELECT 1/0');
          return db.query(sql, values);
        },
      };
    },
  };
  const origin = 'http://127.0.0.1:3000';
  const router = createApiRouter(database, provider, randomBytes(32), { mail, origin });
  const server = createServer(createApp({ router, log: item => logs.push(item) })).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const owner = 'owner-one';
  const registrar = 'registrar-one';
  const staff = '/api/v1/staff/invitations';
  const details = { email: 'staff-invite@example.test', display_name: 'Test Employee' };
  async function request(path, token, body, key, source = origin) {
    const headers = { Origin: source, 'Content-Type': 'application/json' };
    if (key) headers['Idempotency-Key'] = key;
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const data = await response.json();
    assert.doesNotMatch(JSON.stringify(data), /@example|provider_sub|secret|fingerprint|proof_digest/);
    return { status: response.status, data, location: response.headers.get('location') };
  }
  try {
    const key = randomUUID();
    assert.equal((await request(staff, null, details, key)).status, 401);
    assert.equal((await request(staff, registrar, details, key)).status, 403);
    assert.equal((await request(staff, owner, details, key, 'https://elsewhere.test')).status, 403);
    assert.equal((await request(staff, owner, details)).status, 400);
    assert.equal((await request(staff, owner, { ...details, role: 'owner' }, key)).status, 400);
    assert.equal((await request(staff, owner, { ...details, email: 'outside@other.test' }, key)).status, 403);
    assert.equal(calls, 0);
    const issued = await request(staff, owner, details, key);
    assert.equal(issued.status, 201);
    assert.equal(issued.data.delivery, 'unknown');
    assert.deepEqual((await request(issued.location, owner)).data, issued.data);
    assert.equal((await request(issued.location, registrar)).status, 404);
    assert.equal((await request(staff, owner, { ...details, display_name: 'Changed' }, key)).status, 409);
    assert.equal(messages.length, 1);
    failDelivery = false;
    const resend = '/api/v1/invitations/' + issued.data.invitation_id + '/resend';
    const reset = { resend_welcome: true };
    assert.equal((await request(resend, registrar, reset)).status, 403);
    const retry = await request(resend, owner, reset);
    assert.equal(retry.status, 201);
    assert.equal(retry.data.delivery, 'accepted');
    assert.equal((await request(resend, owner, reset)).status, 409);
    assert.equal(welcomes, 1);
    assert.notEqual(messages[0].secret, messages[1].secret);
    const [user] = users.values();
    user.status = 'CONFIRMED';
    const next = await request('/api/v1/invitations/' + retry.data.invitation_id + '/resend', owner, reset);
    assert.equal(next.status, 201);
    assert.equal(welcomes, 1);
    const revoke = '/api/v1/invitations/' + next.data.invitation_id + '/revoke';
    assert.equal((await request(revoke, owner, {})).status, 200);
    assert.equal((await request(revoke, owner, {})).status, 200);

    const registered = await request('/api/v1/clients', registrar,
      { full_name: 'Invite Test', contact_phone: '+442079460123' }, randomUUID());
    const path = registered.location + '/invitations';
    const client = { email: 'invite-client@example.test' };
    const clientKey = randomUUID();
    assert.equal((await request(path, 'registrar-two', client, clientKey)).status, 404);
    assert.equal((await request(path, 'active-client', client, clientKey)).status, 403);
    const concurrent = await Promise.all([request(path, registrar, client, clientKey),
      request(path, registrar, client, clientKey)]);
    assert.ok(concurrent.every(result => [201, 202].includes(result.status)));
    assert.equal(concurrent[0].location, concurrent[1].location);
    const linked = await request(path, registrar, client, clientKey);
    assert.equal(linked.status, 201);
    assert.equal(calls, 2);
    assert.equal(messages.length, 4);
    assert.equal((await request(linked.location, 'registrar-two')).status, 404);
    assert.equal((await request(linked.location, registrar)).data.delivery, 'accepted');
    assert.equal((await request(linked.location, owner)).status, 200);
    assert.equal((await request(path, owner, client, randomUUID())).status, 409);
    const { rows: [state] } = await pool.query(
      `SELECT a.display_name, a.activated_at, a.role, i.expires_at = i.issued_at + interval '24 hours' AS valid,
        d.activation_state FROM portal.client c JOIN portal.account a USING (account_id)
        JOIN portal.account_invitation i ON i.invitee_account_id = a.account_id
        JOIN portal.invitation_delivery d USING (invitation_id)
        WHERE c.client_id = $1 AND i.invitation_id = $2`, [registered.data.client_id, linked.data.invitation_id]);
    assert.deepEqual(state, { display_name: null, activated_at: null, role: 'client', valid: true, activation_state: 'accepted' });

    const lost = { ...details, email: 'lost@example.test' };
    const lostKey = randomUUID();
    const pending = await request(staff, owner, lost, lostKey);
    assert.equal(pending.status, 202);
    assert.equal((await request(pending.location, owner)).data.status, 'pending');
    failAudit = true;
    assert.equal((await request(staff, owner, lost, lostKey)).status, 500);
    assert.equal(messages.length, 4);
    failAudit = false;
    const recovered = await request(staff, owner, lost, lostKey);
    assert.equal(recovered.status, 201);
    assert.equal(calls, 3);
    assert.equal(messages.length, 5);
    failWelcome = true;
    const uncertain = await request('/api/v1/invitations/' + recovered.data.invitation_id + '/resend', owner, reset);
    assert.equal(uncertain.status, 202);
    assert.equal(uncertain.data.status, 'review_required');
    assert.equal((await request('/api/v1/invitations/' + uncertain.data.invitation_id + '/resend', owner, reset)).status, 409);
    assert.equal(welcomes, 2);
    const duplicate = { ...details, email: 'duplicate@example.test' };
    assert.equal((await request(staff, owner, duplicate, randomUUID())).status, 409);
    assert.equal(messages.length, 5);
    assert.doesNotMatch(JSON.stringify(logs), /@example|Bearer|secret|proof_digest/);
    console.log('Verified staff and client invitation HTTP permissions, concurrent retries, recovery and email failure');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

module.exports = { verifyInvitations };
