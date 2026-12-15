const { createHmac, timingSafeEqual } = require('node:crypto');
const { inTransaction } = require('../../db/transaction');
const { conflict, denied, lockActiveActor, missing } = require('./access');
const { appendAudit, revoke } = require('./invitations');

function accessResult(operation) {
  return {
    operation_id: operation.operation_id, account_id: operation.account_id,
    action: operation.operation_kind, access_state: operation.access_state,
    status: operation.state === 'complete' ? 'complete' :
      operation.state === 'review_required' ? 'review_required' : 'pending',
  };
}

async function lockOwner(db, identity) {
  const actor = await lockActiveActor(db, identity);
  if (actor.role !== 'owner') throw denied();
  return actor;
}

async function lockTarget(db, id) {
  const { rows: [target] } = await db.query(
    'SELECT account_id, role, access_state, auth_subject FROM portal.account WHERE account_id=$1 FOR UPDATE', [id]);
  if (!target) throw missing();
  if (!['employee', 'client'].includes(target.role)) throw denied();
  return target;
}

function fingerprint({ operationKey, userPoolId }, actorId, requestKey, action, target) {
  return createHmac('sha256', operationKey).update(JSON.stringify([
    'account-access-v1', userPoolId, actorId, requestKey, action, target.account_id, target.auth_subject,
  ])).digest();
}

async function reserveAccess(options, identity, id, state, key) {
  const { pool } = options;
  const action = state === 'disabled' ? 'disable' : 'restore';
  try {
    return await inTransaction(pool, async db => {
      const actor = await lockOwner(db, identity);
      if (id === actor.account_id) throw denied();
      const target = await lockTarget(db, id);
      const digest = fingerprint(options, actor.account_id, key, action, target);
      const { rows: [existing] } = await db.query(
        'SELECT * FROM portal.identity_operation WHERE actor_account_id=$1 AND request_key=$2',
        [actor.account_id, key]);
      if (existing) {
        if (!timingSafeEqual(existing.request_fingerprint, digest) ||
            (existing.state === 'complete' && target.access_state !== state)) throw conflict();
        return existing.operation_id;
      }
      if (target.access_state === state) throw conflict();
      const { rows: [operation] } = await db.query(
        `INSERT INTO portal.identity_operation
           (actor_account_id, request_key, operation_kind, target_key, request_fingerprint)
         VALUES ($1,$2,$3,$4,$5) RETURNING operation_id`,
        [actor.account_id, key, action, 'account:' + id, digest]);
      await db.query('UPDATE portal.identity_operation SET account_id=$1 WHERE operation_id=$2',
        [id, operation.operation_id]);
      if (action === 'disable') {
        await db.query("UPDATE portal.account SET access_state='disabled' WHERE account_id=$1", [id]);
        const { rows } = await db.query(
          `SELECT invitation_id FROM portal.account_invitation WHERE invitee_account_id=$1
           AND redeemed_at IS NULL AND revoked_at IS NULL FOR UPDATE`, [id]);
        for (const row of rows) await revoke(db, actor, row.invitation_id, 'account_disabled');
        await appendAudit(db, actor, 'account.disabled', 'account', id, { from: 'enabled', to: 'disabled' });
      }
      return operation.operation_id;
    });
  } catch (error) {
    if (error.code === '23505') throw conflict();
    throw error;
  }
}

module.exports = { accessResult, reserveAccess, lockOwner, lockTarget, fingerprint };
