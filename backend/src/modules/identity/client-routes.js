const { readOnlyRoute } = require('../../routes/read-only');
const { parseJson, withIdentityResponse } = require('./http');
const { requireIdentity } = require('./access');
const { readClient, registerClient } = require('./clients');

const collection = '/api/v1/clients';

function registerClientRoutes(router, pool, provider, operationKey) {
  const authenticate = requireIdentity(pool, provider);
  readOnlyRoute(router, collection + '/:clientId', authenticate, withIdentityResponse(async (req, res) => {
    res.json(await readClient(pool, res.locals.identity, req.params.clientId));
  }));

  if (operationKey) {
    router.post(collection, authenticate, parseJson, withIdentityResponse(async (req, res) => {
      const client = await registerClient(pool, res.locals.identity, operationKey, req.get('Idempotency-Key'), req.body);
      res.location(collection + '/' + client.client_id).status(201).json(client);
    }));
  }
}

module.exports = { registerClientRoutes };
