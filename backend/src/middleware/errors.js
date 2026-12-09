function sendError(res, status, code, message) {
  res.status(status).json({
    error: { code, message },
    requestId: res.locals.requestId,
  });
}

function notFound(_req, res) {
  sendError(res, 404, 'NOT_FOUND', 'Route not found');
}

function errorHandler(log) {
  return (_error, _req, res, next) => {
    log({
      level: 'error',
      event: 'request_failed',
      requestId: res.locals.requestId,
    });

    if (res.headersSent) {
      // Express closes the response if it can no longer send a JSON error.
      return next(new Error('Response interrupted'));
    }
    sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  };
}

module.exports = { sendError, notFound, errorHandler };
