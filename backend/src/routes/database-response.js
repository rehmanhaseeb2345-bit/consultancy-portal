const { sendError } = require('../middleware/errors');

const unavailableCodes = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN',
  '28000', '28P01', '3D000', '3F000', '42501', '42P01', '42703',
  '53300', '57014', '57P01', '57P02', '57P03', '57P04',
]);

// pg emits some connection and timeout errors without a code.
const unavailableMessages = new Set([
  'Connection terminated',
  'Connection terminated unexpectedly',
  'Connection terminated due to connection timeout',
  'timeout exceeded when trying to connect',
  'Query read timeout',
]);

function databaseUnavailable(res) {
  return sendError(res, 503, 'DATABASE_UNAVAILABLE', 'Database is temporarily unavailable');
}

function withDatabaseResponse(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      const code = error?.code;
      if (unavailableCodes.has(code) ||
          (typeof code === 'string' && /^08[A-Z0-9]{3}$/.test(code)) ||
          (!code && unavailableMessages.has(error?.message))) {
        return databaseUnavailable(res);
      }
      throw error;
    }
  };
}

module.exports = { databaseUnavailable, withDatabaseResponse };
