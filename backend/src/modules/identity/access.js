const { sendError } = require('../../middleware/errors');
const { withDatabaseResponse } = require('../../routes/database-response');

class IdentityError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const invalid = () => new IdentityError(401, 'INVALID_IDENTITY', 'A valid access token is required');
const denied = () => new IdentityError(403, 'ACCESS_DENIED', 'Access denied');
const missing = () => new IdentityError(404, 'IDENTITY_NOT_FOUND', 'Record not found');
const conflict = () => new IdentityError(409, 'IDENTITY_CONFLICT', 'The identity request conflicts with existing state');
const unavailable = () => new IdentityError(503, 'IDENTITY_UNAVAILABLE', 'Identity service is temporarily unavailable');
const badInput = () => new IdentityError(400, 'INVALID_IDENTITY_REQUEST', 'Invalid identity request');

function canonicalEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || /[\x00-\x1f\x7f]/.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw badInput();
  }
  return email;
}

async function liveProfile(provider, authorization) {
  const match = /^Bearer ([^\s,]+)$/i.exec(authorization ?? '');
  if (!match) throw invalid();
  let claims;
  let identity;
  try {
    claims = await provider.verifyAccessToken(match[1]);
    if (!claims?.sub) throw invalid();
    identity = await provider.getUser(match[1]);
  } catch (error) {
    if (error instanceof IdentityError && error.status === 401) throw error;
    throw unavailable();
  }
  if (identity?.sub !== claims.sub) throw invalid();
  // Only the signed authentication time counts. Refreshing a token changes its issue time.
  const authTime = Number.isSafeInteger(claims.auth_time) && claims.auth_time > 0 ? claims.auth_time : null;
  return { ...identity, authTime };
}

async function authenticate(pool, provider, authorization, pending = false) {
  const identity = await liveProfile(provider, authorization);

  const { rows: [account] } = await pool.query(
    `SELECT account_id, auth_subject, role, access_state, activated_at, reauth_after
     FROM portal.account WHERE auth_subject = $1`, [identity.sub]);
  if (!account || account.access_state !== 'enabled' ||
      pending !== (account.activated_at === null) || (!pending && identity.emailVerified !== true)) {
    throw denied();
  }
  checkSession(account, identity.authTime);
  return Object.freeze({
    authTime: identity.authTime,
    accountId: account.account_id,
    subject: account.auth_subject,
    role: account.role,
    emailVerified: identity.emailVerified === true,
  });
}

function checkSession(account, authTime) {
  if (account.reauth_after && !(authTime * 1000 > account.reauth_after.getTime())) throw invalid();
}

function requireIdentity(pool, provider, { pending = false } = {}) {
  return withDatabaseResponse(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.locals.identity = await authenticate(pool, provider, req.get('Authorization'), pending);
      next();
    } catch (error) {
      if (!(error instanceof IdentityError)) throw error;
      sendError(res, error.status, error.code, error.message);
    }
  });
}

async function lockActiveActor(db, identity) {
  const { rows: [actor] } = await db.query(
    `SELECT account_id, role, reauth_after FROM portal.account
     WHERE account_id = $1 AND auth_subject = $2
       AND access_state = 'enabled' AND activated_at IS NOT NULL FOR SHARE`,
    [identity.accountId, identity.subject]);
  if (!actor || identity.emailVerified !== true) throw denied();
  checkSession(actor, identity.authTime);
  return actor;
}

function requireClientRegistrar(actor, client) {
  if (!['owner', 'employee'].includes(actor.role)) throw denied();
  if (!client || (actor.role === 'employee' && client.registered_by_account_id !== actor.account_id)) {
    throw missing();
  }
}

module.exports = {
  IdentityError, liveProfile, checkSession, authenticate, requireIdentity, lockActiveActor, requireClientRegistrar,
  canonicalEmail, badInput, invalid, denied, missing, conflict, unavailable,
};
