const { timingSafeEqual } = require('node:crypto');
const { conflict, missing } = require('./access');
const { appendAudit } = require('./invitations');
const { accessResult, fingerprint, lockOwner, lockTarget } = require('./account-access');

async function evidence(db, { userPoolId, clientId }) {
  const { rows: [row] } = await db.query(
    `SELECT evidence_id FROM portal.restore_evidence
     WHERE pool_id=$1 AND client_id=$2 AND checked_at <= clock_timestamp() AND expires_at > clock_timestamp()`,
    [userPoolId, clientId]);
  return row?.evidence_id;
}

async function reconcileProvider(provider, subject, restore, approved, onEnable) {
  if (restore && !approved) return 'review_required';
  const matches = user => user?.sub === subject && typeof user.enabled === 'boolean';
  try {
    const current = await provider.getBySubject(subject);
    if (!matches(current)) return 'review_required';
    // A lost enable response may have left the provider enabled. Start from suspension again.
    if (current.enabled) await provider.disableUser(subject);
    await provider.revokeSessions(subject);
    const suspended = await provider.getBySubject(subject);
    if (!matches(suspended) || suspended.enabled) return 'review_required';
    if (!restore) return 'complete';
    if (await provider.sessionControlsReady() !== true) return 'review_required';
    onEnable();
    await provider.enableUser(subject);
    await provider.revokeSessions(subject);
    const restored = await provider.getBySubject(subject);
    if (matches(restored) && restored.enabled && await provider.sessionControlsReady() === true) return 'complete';
    return 'review_required';
  } catch {
    // Network failures can occur after Cognito accepted a command. Never infer success.
    return 'in_progress';
  }
}

async function operationById(db, id, actorId) {
  const { rows: [op] } = await db.query(
    `SELECT o.*, a.access_state, a.auth_subject FROM portal.identity_operation o
     JOIN portal.account a ON a.account_id=o.account_id
     WHERE o.operation_id=$1 AND o.actor_account_id=$2 AND o.operation_kind IN ('disable','restore')`,
    [id, actorId]);
  if (!op) throw missing();
  return op;
}

// A session lock serializes remote work even across server processes. Neither database
// transaction holds any row locks while waiting for the provider. A disconnect releases the lock.
async function reconcileAccess(options, identity, id) {
  return runAttempt(options, identity, id);
}

// The worker may only finish previously authorised suspensions. Never grant access in the background.
async function resumeSuspension(options) {
  const { rows: [job] } = await options.pool.query(
    `SELECT operation_id, actor_account_id FROM portal.identity_operation
     WHERE operation_kind='disable' AND state IN ('reserved','in_progress') AND attempts < 3
     ORDER BY attempts, created_at LIMIT 1`);
  if (job) return runAttempt(options, null, job.operation_id, job.actor_account_id);
}

async function runAttempt(options, identity, id, workerActorId) {
  const { pool, provider } = options;
  const db = await pool.connect();
  let locked = false;
  let claiming = false;
  let enablingSubject;
  let committing = false;
  let discard;
  const onError = error => { discard = error; };
  db.on?.('error', onError);
  try {
    await db.query('BEGIN');
    const actor = identity ? await lockOwner(db, identity) : { account_id: workerActorId };
    claiming = true;
    const { rows: [claim] } = await db.query(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 17)) AS acquired', [id]);
    locked = claim.acquired;
    claiming = false;
    const op = await operationById(db, id, actor.account_id);
    if (!locked || op.state === 'complete' || (!identity &&
        (op.operation_kind !== 'disable' || op.attempts >= 3 || op.state === 'review_required'))) {
      await db.query('COMMIT');
      return accessResult(op);
    }
    const target = await lockTarget(db, op.account_id);
    const expected = fingerprint(options, actor.account_id, op.request_key, op.operation_kind, target);
    if (target.access_state !== 'disabled' || !timingSafeEqual(op.request_fingerprint, expected)) throw conflict();
    const restore = op.operation_kind === 'restore';
    const approval = restore && await evidence(db, options);
    await db.query(
      "UPDATE portal.identity_operation SET state='in_progress', attempts=attempts+1 WHERE operation_id=$1", [id]);
    await db.query('COMMIT');

    let state = await reconcileProvider(provider, target.auth_subject, restore, approval,
      () => { enablingSubject = target.auth_subject; });
    if (discard) throw discard;
    await db.query('BEGIN');
    if (identity) await lockOwner(db, identity);
    const current = await lockTarget(db, op.account_id);
    if (current.auth_subject !== target.auth_subject || current.access_state !== 'disabled') throw conflict();
    if (restore && state === 'complete') {
      if (approval !== await evidence(db, options)) {
        state = 'review_required';
      } else {
        await db.query("UPDATE portal.account SET access_state='enabled' WHERE account_id=$1", [op.account_id]);
        await appendAudit(db, actor, 'account.enabled', 'account', op.account_id,
          { from: 'disabled', to: 'enabled', evidence_id: approval });
      }
    }
    await db.query('UPDATE portal.identity_operation SET state=$1 WHERE operation_id=$2', [state, id]);
    const event = state === 'complete' ? 'identity.revocation_confirmed' : 'identity.revocation_failed';
    const detail = { operation_id: id, action: op.operation_kind, outcome: state };
    if (identity) {
      await appendAudit(db, actor, event, 'account', op.account_id, detail);
    } else {
      await db.query(
        `INSERT INTO portal.audit_event (actor_kind, action, target_kind, target_key, occurred_at, change_detail)
         VALUES ('system',$1,'account',$2,clock_timestamp(),$3)`, [event, op.account_id, detail]);
    }
    const result = accessResult(await operationById(db, id, actor.account_id));
    // A lost COMMIT response is ambiguous. Never reverse a potentially committed restore.
    committing = state === 'complete';
    await db.query('COMMIT');
    return result;
  } catch (error) {
    if (claiming) discard = error;
    try { await db.query('ROLLBACK'); } catch (failure) { discard = failure; }
    throw error;
  } finally {
    if (enablingSubject && !committing && !discard) {
      // A failed restore may have enabled Cognito. Local access remains blocked even if this fails.
      await reconcileProvider(provider, enablingSubject, false, false);
    }
    if (locked && !discard) {
      try { await db.query('SELECT pg_advisory_unlock(hashtextextended($1, 17))', [id]); }
      catch (error) { discard = error; }
    }
    db.off?.('error', onError);
    db.release(discard);
  }
}

module.exports = { evidence, reconcileAccess, resumeSuspension };
