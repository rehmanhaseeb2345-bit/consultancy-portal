const { createHmac, timingSafeEqual } = require('node:crypto');
const { setTimeout: wait } = require('node:timers/promises');
const { inTransaction } = require('../../db/transaction');
const { badInput, canonicalEmail, conflict, denied, lockActiveActor, requireClientRegistrar, unavailable } = require('./access');
const { uuid, appendAudit, insertInvitation, deliverActivation } = require('./invitations');

async function checkTarget(db, actor, clientId, lock = false) {
  if (!clientId) {
    if (actor.role !== 'owner') throw denied();
    return null;
  }
  if (actor.role === 'client') throw denied();
  const { rows: [client] } = await db.query(
    `SELECT account_id, registered_by_account_id FROM portal.client
     WHERE client_id = $1 ${lock ? 'FOR UPDATE' : ''}`, [clientId]);
  requireClientRegistrar(actor, client);
  return client;
}

function hmac(key, values) {
  return createHmac('sha256', key).update(JSON.stringify(values)).digest();
}

async function reserve(pool, identity, request, key) {
  const emailFingerprint = hmac(key, ['identity-email-v1', request.email]);
  const target = request.clientId ? 'client:' + request.clientId : 'employee:' + emailFingerprint.toString('hex');
  try {
    return await inTransaction(pool, async db => {
      const actor = await lockActiveActor(db, identity);
      const client = await checkTarget(db, actor, request.clientId);
      const fingerprint = hmac(key, ['identity-provision-v1', request.requestKey, actor.account_id, target,
        request.role, request.email, request.displayName]);
      const find = () => db.query(
        `SELECT * FROM portal.identity_operation WHERE actor_account_id = $1 AND request_key = $2`,
        [actor.account_id, request.requestKey]);
      let { rows: [operation] } = await find();
      if (!operation) {
        if (client?.account_id) throw conflict();
        const inserted = await db.query(
          `INSERT INTO portal.identity_operation
             (actor_account_id, request_key, target_key, request_fingerprint, email_fingerprint)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (actor_account_id, request_key) DO NOTHING RETURNING *`,
          [actor.account_id, request.requestKey, target, fingerprint, emailFingerprint]);
        operation = inserted.rows[0] ?? (await find()).rows[0];
      }
      if (!timingSafeEqual(operation.request_fingerprint, fingerprint)) throw conflict();
      return operation;
    });
  } catch (error) {
    if (error.code === '23505') throw conflict();
    throw error;
  }
}

function sameUser(user, email, operationId) {
  return user?.enabled !== false && typeof user?.sub === 'string' && user.sub.length > 0 &&
    typeof user.username === 'string' && user.username.length > 0 &&
    user.operationId === operationId && typeof user.email === 'string' &&
    user.email.trim().toLowerCase() === email;
}

async function lookup(provider, request) {
  for (const delay of [0, 25, 75]) {
    if (delay) await wait(delay);
    const matches = await provider.findByEmail(request.email);
    if (matches.length > 1) return { review: true };
    if (matches.length === 1) {
      const user = await provider.getBySubject(matches[0].sub);
      if (user) return user.sub === matches[0].sub ? { user } : { review: true };
    }
  }
  return {};
}

function pending(operationId, status = 'pending') {
  return { operation_id: operationId, status };
}

async function confirmProvider(pool, provider, request, operation) {
  const operationId = operation.operation_id;
  const { rowCount: claimed } = await pool.query(
    `UPDATE portal.identity_operation SET state = 'in_progress', attempts = attempts + 1
     WHERE operation_id = $1 AND state = 'reserved'`, [operationId]);
  let result;
  try {
    result = claimed
      ? { user: await provider.createPending({ email: request.email, operationId }) }
      : await lookup(provider, request);
  } catch (error) {
    if (claimed && error.name === 'UsernameExistsException') {
      await pool.query(
        `UPDATE portal.identity_operation SET state = 'review_required'
         WHERE operation_id = $1 AND state = 'in_progress'`, [operationId]);
      throw conflict();
    }
    if (claimed && (error?.notSent === true ||
        ['CredentialsProviderError', 'AccessDeniedException', 'TooManyRequestsException'].includes(error.name))) {
      await pool.query(
        `UPDATE portal.identity_operation SET state = 'reserved'
         WHERE operation_id = $1 AND state = 'in_progress'`, [operationId]);
      throw unavailable();
    }
    return;
  }
  if (result.review || (result.user && !sameUser(result.user, request.email, operationId))) {
    await pool.query(
      `UPDATE portal.identity_operation SET state = 'review_required'
       WHERE operation_id = $1 AND state = 'in_progress'`, [operationId]);
  } else if (result.user) {
    await pool.query(
      `UPDATE portal.identity_operation
       SET state = 'provider_confirmed', provider_username = $2, provider_sub = $3
       WHERE operation_id = $1 AND state = 'in_progress'`,
      [operationId, result.user.username, result.user.sub]);
  }
}

async function finish(pool, identity, request, operationId) {
  return inTransaction(pool, async db => {
    const actor = await lockActiveActor(db, identity);
    const { rows: [operation] } = await db.query(
      `SELECT * FROM portal.identity_operation WHERE operation_id = $1 FOR UPDATE`, [operationId]);
    const client = await checkTarget(db, actor, request.clientId, true);
    if (operation.state === 'complete') {
      const { rows: [invitation] } = await db.query(
        'SELECT invitation_id, expires_at FROM portal.account_invitation WHERE invitation_id = $1',
        [operation.invitation_id]);
      return {
        ...invitation, operation_id: operationId, account_id: operation.account_id,
        status: 'complete', delivery: operation.delivery_state ?? 'unknown',
      };
    }
    if (operation.state !== 'provider_confirmed') {
      return pending(operationId, operation.state === 'review_required' ? 'review_required' : 'pending');
    }
    if (client?.account_id) throw conflict();
    const { rows: [{ account_id: accountId }] } = await db.query(
      `INSERT INTO portal.account (auth_subject, display_name, role, access_state)
       VALUES ($1, $2, $3, 'enabled') RETURNING account_id`,
      [operation.provider_sub, request.displayName, request.role]);
    await appendAudit(db, actor, 'account.provisioned', 'account', accountId, { role: request.role });
    if (client) {
      await db.query('UPDATE portal.client SET account_id = $1 WHERE client_id = $2', [accountId, request.clientId]);
      await appendAudit(db, actor, 'client.linked', 'client', request.clientId, { account_id: accountId });
    }
    const invitation = await insertInvitation(db, actor, accountId, request.email);
    await db.query(
      `UPDATE portal.identity_operation SET state = 'complete', account_id = $2, invitation_id = $3
       WHERE operation_id = $1`, [operationId, accountId, invitation.invitation_id]);
    return { ...invitation, operation_id: operationId, account_id: accountId, status: 'complete' };
  });
}

function createProvisioner({ pool, provider, mail, operationKey }) {
  if (!Buffer.isBuffer(operationKey) || operationKey.length < 32) throw new Error('A 32-byte operation key is required');
  const key = Buffer.from(operationKey);
  return async (identity, input) => {
    if (!input || typeof input !== 'object') throw badInput();
    const request = {
      clientId: input.clientId === undefined ? null : uuid(input.clientId),
      requestKey: uuid(input.requestKey),
      email: canonicalEmail(input.email),
    };
    request.role = request.clientId ? 'client' : 'employee';
    request.displayName = typeof input.displayName === 'string' ? input.displayName.trim() : null;
    if (request.clientId ? input.displayName !== undefined :
        !request.displayName || request.displayName.length > 200 || request.displayName.includes('\0')) {
      throw badInput();
    }

    mail.checkRecipient?.(request.email);
    const operation = await reserve(pool, identity, request, key);
    if (operation.state === 'reserved' || operation.state === 'in_progress') {
      await confirmProvider(pool, provider, request, operation);
    } else if (operation.state === 'provider_confirmed') {
      let user;
      try {
        user = await provider.getBySubject(operation.provider_sub);
      } catch {
        return pending(operation.operation_id);
      }
      if (!user) return pending(operation.operation_id);
      if (!sameUser(user, request.email, operation.operation_id) || user.sub !== operation.provider_sub ||
          user.username !== operation.provider_username) {
        await pool.query(
          `UPDATE portal.identity_operation SET state = 'review_required'
           WHERE operation_id = $1 AND state = 'provider_confirmed'`, [operation.operation_id]);
        return pending(operation.operation_id, 'review_required');
      }
    }
    const result = await finish(pool, identity, request, operation.operation_id);
    if (!result.secret) return result;
    return deliverActivation(pool, mail, request.email, result);
  };
}

module.exports = { createProvisioner };
