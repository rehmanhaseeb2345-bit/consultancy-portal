const { sendError } = require('../../middleware/errors');
const { readOnlyRoute } = require('../../routes/read-only');
const { badInput, canonicalEmail, denied, liveProfile, missing, requireIdentity } = require('./access');
const { parseJson, withIdentityResponse } = require('./http');
const { resendInvitation, revokeInvitation, uuid } = require('./invitations');
const { redeemInvitation } = require('./redemption');
const { createProvisioner } = require('./provisioning');

function validateFields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !allowed.includes(key))) throw badInput();
}

async function readOperation(pool, identity, id) {
  const { rows: [operation] } = await pool.query(
    `SELECT o.operation_id, o.state, o.account_id, o.invitation_id, o.delivery_state, i.expires_at
     FROM portal.identity_operation o
     JOIN portal.account a ON a.account_id = $1 AND a.auth_subject = $2
     LEFT JOIN portal.account_invitation i ON i.invitation_id = o.invitation_id
     WHERE o.operation_id = $3 AND o.operation_kind = 'provision'
       AND a.access_state = 'enabled' AND a.activated_at IS NOT NULL
       AND (a.role = 'owner' OR (a.role = 'employee' AND o.actor_account_id = a.account_id AND EXISTS (
         SELECT 1 FROM portal.client c WHERE o.target_key = 'client:' || c.client_id::text
           AND c.registered_by_account_id = a.account_id)))`, [identity.accountId, identity.subject, uuid(id)]);
  if (!operation) throw missing();
  if (operation.state !== 'complete') {
    return { operation_id: operation.operation_id, status: operation.state === 'review_required' ? 'review_required' : 'pending' };
  }
  return {
    operation_id: operation.operation_id, status: 'complete', account_id: operation.account_id,
    invitation_id: operation.invitation_id, expires_at: operation.expires_at, delivery: operation.delivery_state ?? 'unknown',
  };
}

function registerInvitationRoutes(router, options) {
  const { pool, provider, mail, origin, operationKey } = options;
  const authenticate = requireIdentity(pool, provider);
  const counts = new Map();
  let resetAt = 0;

  // Single-process development limits. Discard all counters at the end of the minute.
  function limit(key, maximum, res) {
    const now = Date.now();
    if (now >= resetAt) {
      counts.clear();
      resetAt = now + 60000;
    }
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count <= maximum) return false;
    res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
    sendError(res, 429, 'RATE_LIMITED', 'Too many requests. Try again later.');
    return true;
  }

  function guard(req, res, next) {
    res.set('Cache-Control', 'no-store');
    if (req.get('Origin') !== undefined && req.get('Origin') !== origin) {
      return sendError(res, 403, 'ACCESS_DENIED', 'Access denied');
    }
    if (!limit('ip:' + req.ip, 60, res)) next();
  }

  function staff(req, res, next) {
    const actor = res.locals.identity;
    if (!['owner', 'employee'].includes(actor.role)) return sendError(res, 403, 'ACCESS_DENIED', 'Access denied');
    if (!limit('actor:' + actor.accountId, 30, res)) next();
  }

  router.post('/api/v1/invitations/:id/redeem', guard, parseJson, withIdentityResponse(async (req, res) => {
    validateFields(req.body, ['secret']);
    const id = uuid(req.params.id);
    const { secret } = req.body;
    if (typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw badInput();
    const profile = await liveProfile(provider, req.get('Authorization'));
    if (limit('redeemer:' + profile.sub, 20, res) || limit('proof:' + id + ':' + profile.sub, 12, res)) return;
    res.json(await redeemInvitation(pool, profile, id, secret));
  }));

  if (!mail) return;
  const provision = createProvisioner(options);
  const protectedRoute = [guard, authenticate, staff];
  const issue = withIdentityResponse(async (req, res) => {
    const actor = res.locals.identity;
    const clientId = req.params.clientId;
    if (!clientId && actor.role !== 'owner') throw denied();
    validateFields(req.body, clientId ? ['email'] : ['display_name', 'email']);
    const email = canonicalEmail(req.body.email);
    const requestKey = uuid(req.get('Idempotency-Key'));
    const target = clientId ? { clientId: uuid(clientId) } : { displayName: req.body.display_name };
    if (limit('email:' + email, 8, res) || (clientId && limit('client:' + target.clientId, 8, res))) return;
    const result = await provision(actor, { email, requestKey, ...target });
    res.location('/api/v1/identity-operations/' + result.operation_id)
      .status(result.status === 'complete' ? 201 : 202).json(result);
  });

  router.post('/api/v1/staff/invitations', ...protectedRoute, parseJson, issue);
  router.post('/api/v1/clients/:clientId/invitations', ...protectedRoute, parseJson, issue);
  readOnlyRoute(router, '/api/v1/identity-operations/:id', ...protectedRoute, withIdentityResponse(async (req, res) => {
    res.json(await readOperation(pool, res.locals.identity, req.params.id));
  }));

  function optionalJson(req, res, next) {
    if (req.originalUrl.includes('?')) return sendError(res, 400, 'INVALID_REQUEST', 'Unexpected query string');
    if (req.get('Transfer-Encoding') || Number(req.get('Content-Length')) > 0) return parseJson(req, res, next);
    req.body = {};
    next();
  }

  router.post('/api/v1/invitations/:id/resend', ...protectedRoute, optionalJson, withIdentityResponse(async (req, res) => {
    validateFields(req.body, ['resend_welcome']);
    if (req.body.resend_welcome !== undefined && typeof req.body.resend_welcome !== 'boolean') throw badInput();
    const id = uuid(req.params.id);
    if (limit('resend:' + id, 5, res)) return;
    const result = await resendInvitation(pool, provider, mail, res.locals.identity, id,
      { resendWelcome: req.body.resend_welcome, operationKey });
    res.status(result.status === 'review_required' ? 202 : 201).json(result);
  }));
  router.post('/api/v1/invitations/:id/revoke', ...protectedRoute, optionalJson, withIdentityResponse(async (req, res) => {
    validateFields(req.body, []);
    res.json(await revokeInvitation(pool, res.locals.identity, req.params.id));
  }));
}

module.exports = { registerInvitationRoutes };
