const { denied, requireIdentity } = require('./access');
const { sendError } = require('../../middleware/errors');
const { withDatabaseResponse } = require('../../routes/database-response');
const { readOnlyRoute } = require('../../routes/read-only');

function registerMeRoute(router, pool, provider) {
  const authenticate = requireIdentity(pool, provider);
  readOnlyRoute(router, '/api/v1/me', authenticate, withDatabaseResponse(async (_req, res) => {
    const identity = res.locals.identity;
    const { rows: [summary] } = await pool.query(
      `SELECT a.account_id, a.role, a.display_name, c.client_id
       FROM portal.account a LEFT JOIN portal.client c ON c.account_id = a.account_id
       WHERE a.account_id = $1 AND a.auth_subject = $2 AND a.access_state = 'enabled'
         AND a.activated_at IS NOT NULL AND (a.reauth_after IS NULL OR a.reauth_after < to_timestamp($3))`,
      [identity.accountId, identity.subject, identity.authTime]);
    if (!summary) {
      const error = denied();
      return sendError(res, error.status, error.code, error.message);
    }
    res.json(summary);
  }));
}

module.exports = { registerMeRoute };
