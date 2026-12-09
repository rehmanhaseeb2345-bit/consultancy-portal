const profiles = {
  development: 'portal_dev',
  test: 'portal_test',
};

function readInteger(value, name, fallback, max) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1 || number > max) {
    throw new Error(name + ' must be a positive integer in range');
  }
  return number;
}

function validateDatabaseUrl(value, database) {
  let url;
  try {
    url = new URL(value);
    decodeURIComponent(url.password);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.pathname !== '/' + database ||
      url.username !== database + '_runtime' ||
      !url.password ||
      url.search || url.hash) {
    throw new Error('DATABASE_URL must use the local runtime login for NODE_ENV without URL options');
  }
  return value;
}

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV ?? 'development';
  if (!Object.hasOwn(profiles, nodeEnv)) {
    throw new Error('NODE_ENV must be development or test');
  }

  const host = env.HOST ?? '127.0.0.1';
  if (!['127.0.0.1', '::1'].includes(host)) {
    throw new Error('HOST must be a loopback address');
  }

  const logLevel = env.LOG_LEVEL ?? 'info';
  if (!['info', 'error', 'silent'].includes(logLevel)) {
    throw new Error('LOG_LEVEL must be info, error or silent');
  }

  return {
    nodeEnv,
    host,
    port: readInteger(env.PORT, 'PORT', 3000, 65535),
    databaseUrl: validateDatabaseUrl(env.DATABASE_URL, profiles[nodeEnv]),
    poolMax: readInteger(env.DB_POOL_MAX, 'DB_POOL_MAX', 5, Number.MAX_SAFE_INTEGER),
    logLevel,
  };
}

module.exports = { loadConfig };
