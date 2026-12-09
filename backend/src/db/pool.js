const { Pool } = require('pg');

function createPool({ databaseUrl, poolMax }, onIdleError) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: poolMax,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
    query_timeout: 6000,
    application_name: 'consultancy-portal-backend',
  });

  // Idle connections can fail outside a request. Forward the event to startup's logger.
  pool.on('error', onIdleError);
  return pool;
}

module.exports = { createPool };
