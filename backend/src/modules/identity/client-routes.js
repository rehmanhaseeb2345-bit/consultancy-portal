const express = require('express');
const { sendError } = require('../../middleware/errors');
const { withDatabaseResponse } = require('../../routes/database-response');
const { readOnlyRoute } = require('../../routes/read-only');
const { IdentityError, requireIdentity } = require('./access');
const { readClient, registerClient } = require('./clients');

const collection = '/api/v1/clients';
const json = express.json({ limit: '4kb', inflate: false });

function parseRegistration(req, res, next) {
  if (req.originalUrl.includes('?')) {
    return sendError(res, 400, 'INVALID_REQUEST', 'Client registration accepts no query string');
  }
  if (!req.is('application/json')) {
    return sendError(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Send an application/json request body');
  }
  json(req, res, error => {
    if (!error) return next();
    if (error.status === 413) return sendError(res, 413, 'REQUEST_TOO_LARGE', 'The request body is too large');
    if (error.status === 415) return sendError(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported JSON encoding');
    return sendError(res, 400, 'INVALID_REQUEST', 'Send a valid JSON request body');
  });
}

function withIdentityResponse(handler) {
  return withDatabaseResponse(async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (!(error instanceof IdentityError)) throw error;
      sendError(res, error.status, error.code, error.message);
    }
  });
}

function registerClientRoutes(router, pool, provider, operationKey) {
  const authenticate = requireIdentity(pool, provider);
  readOnlyRoute(router, collection + '/:clientId', authenticate, withIdentityResponse(async (req, res) => {
    res.json(await readClient(pool, res.locals.identity, req.params.clientId));
  }));

  if (operationKey) {
    router.post(collection, authenticate, parseRegistration, withIdentityResponse(async (req, res) => {
      const client = await registerClient(pool, res.locals.identity, operationKey, req.get('Idempotency-Key'), req.body);
      res.location(collection + '/' + client.client_id).status(201).json(client);
    }));
  }
}

module.exports = { registerClientRoutes };
