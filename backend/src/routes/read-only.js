const { sendError } = require('../middleware/errors');

function rejectInput(req, res, next) {
  const hasBody = Number(req.get('Content-Length') ?? 0) > 0 ||
    req.get('Transfer-Encoding') !== undefined;
  if (req.url.includes('?') || hasBody) {
    return sendError(res, 400, 'INVALID_REQUEST', 'This route accepts no query string or request body');
  }
  next();
}

function methodNotAllowed(_req, res) {
  res.set('Allow', 'GET, HEAD');
  sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET or HEAD for this route');
}

function readOnlyRoute(router, path, ...handlers) {
  router.route(path)
    .all((_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    })
    .get(rejectInput, ...handlers)
    .all(methodNotAllowed);
}

module.exports = { readOnlyRoute };
