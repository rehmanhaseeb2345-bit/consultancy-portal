const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { inTransaction } = require('../../db/transaction');
const { badInput, canonicalEmail, conflict, denied, lockActiveActor, missing, unavailable } = require('./access');
const { appendAudit, uuid } = require('./invitations');

const registrationFields = new Set(['full_name', 'contact_phone', 'contact_email', 'preferred_language']);

function text(value, limit) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed.length > limit || /\p{Cc}/u.test(trimmed)) throw badInput();
  return trimmed;
}

function registrationDetails(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(field => !registrationFields.has(field))) throw badInput();
  const phone = text(body.contact_phone, 40);
  const digits = phone.replace(/[ ().-]/g, '');
  if (!phone.startsWith('+') || !/^\+[1-9]\d{6,14}$/.test(digits)) throw badInput();
  return {
    full_name: text(body.full_name, 200),
    contact_phone: digits,
    contact_email: body.contact_email == null ? null : canonicalEmail(body.contact_email),
    preferred_language: body.preferred_language == null ? null : text(body.preferred_language, 40),
  };
}

async function insertClient(db, actor, details) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const reference = 'CL-' + randomBytes(6).toString('hex').toUpperCase();
    const { rows: [client] } = await db.query(
      `INSERT INTO portal.client
         (client_reference, full_name, contact_phone, contact_email, preferred_language, registered_by_account_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT ON CONSTRAINT uq_client_1 DO NOTHING
       RETURNING client_id, client_reference, registered_at`,
      [reference, details.full_name, details.contact_phone, details.contact_email, details.preferred_language,
        actor.account_id]);
    if (client) return client;
  }
  throw unavailable();
}

async function registerClient(pool, identity, operationKey, requestKey, body) {
  const key = uuid(requestKey);
  const details = registrationDetails(body);
  const fingerprint = createHmac('sha256', operationKey)
    .update(JSON.stringify(['client-registration-v1', identity.accountId, key, details])).digest();
  return inTransaction(pool, async db => {
    const actor = await lockActiveActor(db, identity);
    if (actor.role !== 'owner' && actor.role !== 'employee') throw denied();

    // Serialize concurrent retries for this actor and key until the transaction commits.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [actor.account_id + ':' + key]);
    const { rows: [existing] } = await db.query(
      `SELECT c.client_id, c.client_reference, c.registered_at, r.request_fingerprint
       FROM portal.client_registration_request r JOIN portal.client c USING (client_id)
       WHERE r.actor_account_id = $1 AND r.request_key = $2`, [actor.account_id, key]);
    if (existing) {
      const { request_fingerprint: stored, ...client } = existing;
      if (!timingSafeEqual(stored, fingerprint)) throw conflict();
      return { ...client, ...details, has_login: false };
    }

    const client = await insertClient(db, actor, details);
    await db.query(
      `INSERT INTO portal.client_registration_request (actor_account_id, request_key, request_fingerprint, client_id)
       VALUES ($1, $2, $3, $4)`, [actor.account_id, key, fingerprint, client.client_id]);
    await appendAudit(db, actor, 'client.registered', 'client', client.client_id);
    return { ...client, ...details, has_login: false };
  });
}

async function readClient(pool, identity, id) {
  const ownRecord = id === 'me';
  const clientId = ownRecord ? null : uuid(id);
  return inTransaction(pool, async db => {
    const actor = await lockActiveActor(db, identity);
    if (ownRecord && actor.role !== 'client') throw denied();
    const { rows: [client] } = await db.query(
      `SELECT client_id, client_reference, full_name, contact_phone, contact_email, preferred_language
       FROM portal.client
       WHERE ($2 = 'client' AND account_id = $3)
          OR (client_id = $1 AND ($2 = 'owner' OR ($2 = 'employee' AND registered_by_account_id = $3)))
       FOR SHARE`, [clientId, actor.role, actor.account_id]);
    if (!client || (!ownRecord && client.client_id !== clientId)) throw missing();
    return client;
  });
}

module.exports = { readClient, registerClient };
