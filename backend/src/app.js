const express = require('express');
const { requestContext } = require('./middleware/request-context');
const { notFound, errorHandler } = require('./middleware/errors');

function createApp({ router = express.Router(), log = () => {} } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestContext(log));
  app.use(router);
  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}

module.exports = { createApp };
