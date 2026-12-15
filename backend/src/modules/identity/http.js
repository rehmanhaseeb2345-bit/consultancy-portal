const express = require('express');
const { sendError } = require('../../middleware/errors');
const { withDatabaseResponse } = require('../../routes/database-response');
const { IdentityError } = require('./access');

const json = express.json({ limit: '4kb', inflate: false });

function parseJson(req, res, next) {
  if (req.originalUrl.includes('?')) {
    return sendError(res, 400, 'INVALID_REQUEST', 'This route accepts no query string');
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

module.exports = { parseJson, withIdentityResponse };
