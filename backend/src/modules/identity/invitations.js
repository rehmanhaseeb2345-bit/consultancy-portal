const { createHash, randomBytes, randomUUID } = require('node:crypto');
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

async function appendAudit(db, actor, action, kind, key) {
  await db.query(
    `INSERT INTO portal.audit_event
       (actor_account_id, actor_kind, action, target_kind, target_key, occurred_at)
     VALUES ($1, 'human', $2, $3, $4, clock_timestamp())`, [actor.account_id, action, kind, key]);
}

async function insertInvitation(db, actor, accountId, email) {
  const invitationId = randomUUID();
  const secret = randomBytes(32).toString('base64url');
  const digest = invitationDigest(invitationId, email, secret);
  const { rows: [invitation] } = await db.query(
    `WITH issued AS (SELECT clock_timestamp() AS at)
     INSERT INTO portal.account_invitation
       (invitation_id, invitee_account_id, issued_by_account_id, issued_at, expires_at, proof_digest)
     SELECT $1, $2, $3, at, at + interval '24 hours', $4 FROM issued
     RETURNING invitation_id, expires_at`, [invitationId, accountId, actor.account_id, digest]);
  await appendAudit(db, actor, 'invitation.issued', 'account_invitation', invitationId);
  return { ...invitation, secret };
}

async function deliverActivation(mail, email, { secret, ...invitation }) {
  let delivery = 'unknown';
  try {
    await mail.sendActivation({ email, invitationId: invitation.invitation_id, secret });
    delivery = 'accepted';
  } catch {
    // An authorised resend rotates the proof. The secret is never stored for retry.
  }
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

async function revoke(db, actor, invitationId) {
  await db.query(
    `UPDATE portal.account_invitation SET revoked_at = greatest(issued_at, clock_timestamp())
     WHERE invitation_id = $1`, [invitationId]);
  await appendAudit(db, actor, 'invitation.revoked', 'account_invitation', invitationId);
}

async function revokeInvitation(pool, identity, id) {
  const invitationId = uuid(id);
  return inTransaction(pool, async db => {
    const { actor, invitation } = await lockInvitation(db, identity, invitationId);
    if (!invitation.revoked_at) await revoke(db, actor, invitationId);
    return { invitation_id: invitationId, revoked: true };
  });
}

async function resendInvitation(pool, provider, mail, identity, id) {
  const invitationId = uuid(id);
  const subject = await inTransaction(pool, async db => {
    const { target, invitation } = await lockInvitation(db, identity, invitationId);
    if (invitation.revoked_at) throw conflict();
    return target.auth_subject;
  });
  let email;
  try {
    const profile = await provider.getBySubject(subject);
    if (profile?.sub !== subject) throw unavailable();
    email = canonicalEmail(profile.email);
  } catch {
    throw unavailable();
  }
  const replacement = await inTransaction(pool, async db => {
    const { actor, target, invitation } = await lockInvitation(db, identity, invitationId);
    if (target.auth_subject !== subject || invitation.revoked_at) throw conflict();
    await revoke(db, actor, invitationId);
    return insertInvitation(db, actor, target.account_id, email);
  });
  return deliverActivation(mail, email, replacement);
}

module.exports = {
  uuid, invitationDigest, appendAudit, insertInvitation, deliverActivation, revokeInvitation, resendInvitation,
};
