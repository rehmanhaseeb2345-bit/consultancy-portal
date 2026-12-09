const { readOnlyRoute } = require('../../routes/read-only');
const { withDatabaseResponse } = require('../../routes/database-response');
const { listCountries } = require('./service');

function registerLookupRoutes(router, pool) {
  readOnlyRoute(router, '/api/v1/lookups/countries', withDatabaseResponse(async (_req, res) => {
    res.json(await listCountries(pool));
  }));
}

module.exports = { registerLookupRoutes };
