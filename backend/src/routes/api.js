const express = require('express');
const { hasExpectedSchema } = require('../db/readiness');
const { registerLookupRoutes } = require('../modules/lookups/routes');
const { readOnlyRoute } = require('./read-only');
const { databaseUnavailable, withDatabaseResponse } = require('./database-response');

function createApiRouter(pool) {
  const router = express.Router({ strict: true, caseSensitive: true });

  readOnlyRoute(router, '/health', (_req, res) => res.json({ status: 'ok' }));
  readOnlyRoute(router, '/ready', withDatabaseResponse(async (_req, res) => {
    if (!(await hasExpectedSchema(pool))) return databaseUnavailable(res);
    res.json({ status: 'ready' });
  }));
  registerLookupRoutes(router, pool);

  return router;
}

module.exports = { createApiRouter };
