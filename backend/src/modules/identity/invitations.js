const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const { inTransaction } = require('../../db/transaction');
const {
  badInput, canonicalEmail, conflict, denied, lockActiveActor, missing, requireClientRegistrar, unavailable,
} = require('./access');

const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function uuid(value) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw badInput();
  return value.toLowerCase();
}

function invitationDigest(invitationId, email, secret) {
  return createHash('sha256').update(JSON.stringify(['v1', invitationId, email, secret])).digest();
}

async function appendAudit(db, actor, action, kind, key, detail = null) {
  await db.query(
    `INSERT INTO portal.audit_event
       (actor_account_id, actor_kind, action, target_kind, target_key, occurred_at, change_detail)
     VALUES ($1, 'human', $2, $3, $4, clock_timestamp(), $5)`, [actor.account_id, action, kind, key, detail]);
}

async function insertInvitation(db, actor, accountId, email, welcome = false) {
  const invitationId = randomUUID();
  const secret = randomBytes(32).toString('base64url');
  const digest = invitationDigest(invitationId, email, secret);
  const { rows: [invitation] } = await db.query(
    `WITH issued AS (SELECT clock_timestamp() AS at)
     INSERT INTO portal.account_invitation
       (invitation_id, invitee_account_id, issued_by_account_id, issued_at, expires_at, proof_digest)
     SELECT $1, $2, $3, at, at + interval '24 hours', $4 FROM issued
     RETURNING invitation_id, expires_at`, [invitationId, accountId, actor.account_id, digest]);
  await db.query(
    `INSERT INTO portal.invitation_delivery (invitation_id, welcome_state) VALUES ($1, $2)`,
    [invitationId, welcome ? 'requested' : null]);
  await appendAudit(db, actor, 'invitation.issued', 'account_invitation', invitationId,
    { reason: 'pending_activation' });
  return { ...invitation, secret };
}

async function deliverActivation(pool, mail, email, { secret, ...invitation }) {
  let delivery = 'unknown';
  try {
    await mail.sendActivation({ email, invitationId: invitation.invitation_id, secret });
    delivery = 'accepted';
  } catch {
    // An authorised resend rotates the proof. The secret is never stored for retry.
  }
  await pool.query(
    `WITH saved AS (
       UPDATE portal.invitation_delivery SET activation_state = $2 WHERE invitation_id = $1 RETURNING invitation_id
     )
     UPDATE portal.identity_operation SET delivery_state = $2 WHERE invitation_id IN (SELECT invitation_id FROM saved)`,
    [invitation.invitation_id, delivery]);
  return { ...invitation, delivery };
}

async function lockInvitation(db, identity, invitationId) {
  const actor = await lockActiveActor(db, identity);
  if (actor.role === 'client') throw denied();
  const { rows: [target] } = await db.query(
    `SELECT a.account_id, a.auth_subject, a.role, a.access_state, a.activated_at
     FROM portal.account a JOIN portal.account_invitation i ON i.invitee_account_id = a.account_id
     WHERE i.invitation_id = $1 FOR UPDATE OF a`, [invitationId]);
  if (!target) throw missing();
  if (target.role === 'client') {
    const { rows: [client] } = await db.query(
      `SELECT registered_by_account_id FROM portal.client WHERE account_id = $1 FOR SHARE`,
      [target.account_id]);
    requireClientRegistrar(actor, client);
  } else if (actor.role !== 'owner' || target.role !== 'employee') {
    throw denied();
  }
  const { rows: [invitation] } = await db.query(
    `SELECT redeemed_at, revoked_at FROM portal.account_invitation
     WHERE invitation_id = $1 FOR UPDATE`, [invitationId]);
  if (target.access_state !== 'enabled' || target.activated_at !== null || invitation.redeemed_at) {
    throw conflict();
  }
  return { actor, target, invitation };
}

async function revoke(db, actor, invitationId, reason = 'cancelled') {
  await db.query(
    `UPDATE portal.account_invitation SET revoked_at = greatest(issued_at, clock_timestamp())
     WHERE invitation_id = $1`, [invitationId]);
  await appendAudit(db, actor, 'invitation.revoked', 'account_invitation', invitationId, { reason });
}

async function revokeInvitation(pool, identity, id) {
  const invitationId = uuid(id);
  return inTransaction(pool, async db => {
    const { actor, invitation } = await lockInvitation(db, identity, invitationId);
    if (!invitation.revoked_at) await revoke(db, actor, invitationId);
    return { invitation_id: invitationId, revoked: true };
  });
}

async function checkReplacement(db, identity, invitationId, reissue) {
  const locked = await lockInvitation(db, identity, invitationId);
  if (!reissue) {
    if (locked.invitation.revoked_at) throw conflict();
    return locked;
  }
  // A completed restore permits one fresh invitation. Never reopen the earlier proof.
  const { rowCount } = await db.query(
    `SELECT 1 FROM portal.account_invitation old
     WHERE old.invitation_id=$1 AND old.revoked_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM portal.identity_operation o WHERE o.account_id=old.invitee_account_id
         AND o.operation_kind='restore' AND o.state='complete' AND o.created_at >= old.revoked_at)
       AND NOT EXISTS (SELECT 1 FROM portal.account_invitation newer
         WHERE newer.invitee_account_id=old.invitee_account_id AND newer.invitation_id<>old.invitation_id
           AND newer.issued_at >= old.issued_at)`, [invitationId]);
  if (!rowCount) throw conflict();
  return locked;
}

async function resendInvitation(pool, provider, mail, identity, id,
  { resendWelcome = false, operationKey, reissue = false } = {}) {
  const invitationId = uuid(id);
  const operation = await inTransaction(pool, async db => {
    const { target } = await checkReplacement(db, identity, invitationId, reissue);
    const { rows: [record] } = await db.query(
      `SELECT operation_id, provider_sub, provider_username, email_fingerprint
       FROM portal.identity_operation
       WHERE account_id = $1 AND provider_sub = $2 AND operation_kind = 'provision' AND state = 'complete'`,
      [target.account_id, target.auth_subject]);
    if (!record) throw conflict();
    return record;
  });

  let profile;
  try {
    profile = await provider.getBySubject(operation.provider_sub);
  } catch {
    throw unavailable();
  }
  if (!profile || profile.enabled === false || profile.sub !== operation.provider_sub ||
      profile.username !== operation.provider_username || profile.operationId !== operation.operation_id) throw conflict();
  const email = canonicalEmail(profile.email);
  if (!operationKey) throw unavailable();
  const digest = createHmac('sha256', operationKey).update(JSON.stringify(['identity-email-v1', email])).digest();
  if (!digest.equals(operation.email_fingerprint)) throw conflict();
  mail.checkRecipient?.(email);
  if (reissue && (profile.enabled !== true || !['CONFIRMED', 'FORCE_CHANGE_PASSWORD'].includes(profile.status))) {
    throw conflict();
  }
  const welcome = resendWelcome && profile.status === 'FORCE_CHANGE_PASSWORD';
  if (resendWelcome && !welcome && profile.status !== 'CONFIRMED') throw conflict();

  const replacement = await inTransaction(pool, async db => {
    const { actor, target } = await checkReplacement(db, identity, invitationId, reissue);
    if (target.auth_subject !== operation.provider_sub) throw conflict();
    const { rowCount } = await db.query(
      `SELECT 1 FROM portal.invitation_delivery d JOIN portal.account_invitation i USING (invitation_id)
       WHERE i.invitee_account_id = $1 AND d.welcome_state IN ('requested','review_required')`, [target.account_id]);
    if (rowCount) throw conflict();
    if (!reissue) await revoke(db, actor, invitationId, 'replaced');
    return insertInvitation(db, actor, target.account_id, email, welcome);
  });

  // The replacement is committed first. A retry against the old ID cannot reset the password again.
  if (welcome) {
    let state = 'review_required';
    try {
      const current = await provider.getBySubject(operation.provider_sub);
      if (current?.status === 'FORCE_CHANGE_PASSWORD' && current.enabled === true &&
          current.username === profile.username && current.sub === profile.sub &&
          current.operationId === operation.operation_id && canonicalEmail(current.email) === email) {
        await provider.resendWelcome(profile.username);
        state = 'accepted';
      }
    } catch {
      // An uncertain password reset requires operator reconciliation.
    }
    await pool.query('UPDATE portal.invitation_delivery SET welcome_state = $2 WHERE invitation_id = $1',
      [replacement.invitation_id, state]);
    if (state !== 'accepted') return { invitation_id: replacement.invitation_id, status: state, delivery: 'unknown' };
    replacement.welcome = state;
  }
  return deliverActivation(pool, mail, email, replacement);
}

module.exports = {
  uuid, invitationDigest, appendAudit, insertInvitation, deliverActivation, revoke, revokeInvitation, resendInvitation,
};
