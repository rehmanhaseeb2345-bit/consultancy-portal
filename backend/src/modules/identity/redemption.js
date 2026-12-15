const { timingSafeEqual } = require('node:crypto');
const { inTransaction } = require('../../db/transaction');
const { canonicalEmail, checkSession, denied, IdentityError } = require('./access');
const { invitationDigest, appendAudit } = require('./invitations');

async function redeemInvitation(pool, profile, id, secret) {
  if (profile.emailVerified !== true) {
    throw new IdentityError(403, 'EMAIL_UNVERIFIED', 'Verify your email before activating your account');
  }
  const digest = invitationDigest(id, canonicalEmail(profile.email), secret);
  const result = await inTransaction(pool, async db => {
    // Resend and revoke also lock the account before the invitation.
    const { rows: [account] } = await db.query(
      `SELECT account_id, activated_at, reauth_after FROM portal.account
       WHERE auth_subject = $1 AND access_state = 'enabled' FOR UPDATE`, [profile.sub]);
    if (!account) throw denied();
    checkSession(account, profile.authTime);
    const { rows: [invite] } = await db.query(
      `SELECT proof_digest, redeemed_at, revoked_at FROM portal.account_invitation
       WHERE invitation_id = $1 AND invitee_account_id = $2 FOR UPDATE`, [id, account.account_id]);
    if (!invite?.proof_digest || !timingSafeEqual(digest, invite.proof_digest) || invite.revoked_at) throw denied();
    if (invite.redeemed_at && account.activated_at) return 'already_completed';
    if (invite.redeemed_at || account.activated_at) throw denied();

    // Capture one database timestamp after both locks, preserving microsecond precision.
    const { rowCount } = await db.query(
      `WITH instant AS (SELECT clock_timestamp() AS at), redeemed AS (
         UPDATE portal.account_invitation SET redeemed_at = instant.at FROM instant
         WHERE invitation_id = $1 AND issued_at <= instant.at AND instant.at < expires_at
         RETURNING redeemed_at
       )
       UPDATE portal.account SET activated_at = redeemed.redeemed_at FROM redeemed
       WHERE account_id = $2`, [id, account.account_id]);
    if (!rowCount) throw new IdentityError(409, 'INVITATION_INACTIVE', 'This invitation is outside its valid time');
    await appendAudit(db, account, 'invitation.redeemed', 'account_invitation', id, { reason: 'activation' });
    await appendAudit(db, account, 'account.activated', 'account', account.account_id,
      { from: 'pending', to: 'active' });
    return 'activated';
  });

  const { rowCount } = await pool.query(
    `SELECT 1 FROM portal.account WHERE auth_subject = $1 AND access_state = 'enabled'
     AND activated_at IS NOT NULL AND (reauth_after IS NULL OR reauth_after < to_timestamp($2))`, [profile.sub, profile.authTime]);
  if (!rowCount) throw denied();
  return { status: result };
}

module.exports = { redeemInvitation };
