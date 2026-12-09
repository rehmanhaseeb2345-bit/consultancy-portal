const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');

function requestContext(log) {
  return (req, res, next) => {
    const startedAt = performance.now();
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.set('X-Request-ID', requestId);

    res.once('finish', () => {
      log({
        level: 'info',
        event: 'request_completed',
        requestId,
        method: req.method,
        route: typeof req.route?.path === 'string' ? req.route.path : null,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - startedAt),
      });
    });

    next();
  };
}

module.exports = { requestContext };
