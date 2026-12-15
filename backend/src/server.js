const { once } = require('node:events');
const { createServer } = require('node:http');
const { createApp } = require('./app');
const { loadConfig } = require('./config/env');
const { identityConfig } = require('./config/identity');
const { createPool } = require('./db/pool');
const { hasExpectedSchema } = require('./db/readiness');
const { createSesMailer } = require('./modules/identity/ses');
const { createApiRouter } = require('./routes/api');
const { createCognitoProvider } = require('./modules/identity/cognito');
const { createManagedLogin } = require('./modules/identity/managed-login');
const { resumeSuspension } = require('./modules/identity/reconciliation');
const { createHarness } = require('./modules/identity/harness');
const { bootstrapConfig, bootstrapOwner } = require('./modules/identity/bootstrap');

const shutdownTimeoutMs = 10000;

function writeLog(record) {
  const output = record.level === 'error' ? console.error : console.info;
  output(JSON.stringify(record));
}

function run(config, identity, ownerSetup) {
  function log(record) {
    if (config.logLevel === 'info' ||
        (config.logLevel === 'error' && record.level === 'error')) {
      writeLog(record);
    }
  }

  const pool = createPool(config, () => {
    log({ level: 'error', event: 'idle_database_connection_failed' });
  });
  const provider = identity ? createCognitoProvider(identity) : undefined;
  const ownerPool = ownerSetup
    ? createPool({ databaseUrl: ownerSetup.databaseUrl, poolMax: 1 }, () => {
      log({ level: 'error', event: 'owner_database_connection_failed' });
    })
    : undefined;
  const invitations = identity && {
    origin: identity.origin, userPoolId: identity.userPoolId, clientId: identity.clientId,
    mail: identity.mail && createSesMailer(identity.mail),
  };
  const router = createApiRouter(pool, provider, identity?.operationKey, invitations);
  if (provider) {
    const bootstrap = ownerPool ? token => bootstrapOwner(ownerPool, provider, ownerSetup, token) : undefined;
    router.use(createHarness(identity, provider, createManagedLogin(identity), bootstrap, pool, ownerSetup?.subject));
  }
  const server = createServer(createApp({ router, log }));
  let stage = 'database';
  let stopping = false;
  let retryTimer;
  async function retrySuspension() {
    if (stopping) return;
    try {
      const result = await resumeSuspension({ pool, provider, operationKey: identity.operationKey, ...invitations });
      if (result) log({ level: 'info', event: 'suspension_retry', outcome: result.status });
    } catch {
      log({ level: 'error', event: 'suspension_retry_failed' });
    } finally {
      if (!stopping) retryTimer = setTimeout(retrySuspension, 60000).unref();
    }
  }

  const startup = (async () => {
    if (!(await hasExpectedSchema(pool))) {
      stage = 'schema_version';
      throw new Error('Unexpected migration history');
    }
    if (stopping) return;

    stage = 'listen';
    const listening = once(server, 'listening');
    server.listen(config.port, config.host);
    await listening;
    if (!stopping) {
      if (provider) retryTimer = setTimeout(retrySuspension, 30000).unref();
      log({ level: 'info', event: 'server_listening', host: config.host, port: config.port });
    }
  })();

  function stop(reason, exitCode = 0) {
    if (stopping) return;
    stopping = true;
    clearTimeout(retryTimer);
    process.exitCode = exitCode;
    log({ level: 'info', event: 'server_stopping', reason });

    const deadline = setTimeout(() => {
      server.closeAllConnections();
      log({ level: 'error', event: 'shutdown_timed_out' });
      process.exit(1);
    }, shutdownTimeoutMs);

    void (async () => {
      try {
        // If a signal arrives during startup, wait for the bounded preflight.
        await startup.catch(() => {});
        if (server.listening) {
          await new Promise((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
          });
        }
      } catch {
        process.exitCode = 1;
        log({ level: 'error', event: 'http_shutdown_failed' });
      } finally {
        try {
          await Promise.all([pool.end(), ownerPool?.end()]);
        } catch {
          process.exitCode = 1;
          log({ level: 'error', event: 'database_shutdown_failed' });
        }
        clearTimeout(deadline);
        process.off('SIGINT', handleInterrupt);
        process.off('SIGTERM', handleTerminate);
        log({ level: 'info', event: 'server_stopped', exitCode: process.exitCode });
      }
    })();
  }

  const handleInterrupt = () => stop('SIGINT');
  const handleTerminate = () => stop('SIGTERM');
  process.on('SIGINT', handleInterrupt);
  process.on('SIGTERM', handleTerminate);

  void startup.catch(() => {
    if (stopping) return;
    log({ level: 'error', event: 'startup_failed', stage });
    stop('startup_failure', 1);
  });

  server.on('error', () => {
    if (server.listening && !stopping) {
      log({ level: 'error', event: 'http_server_failed' });
      stop('http_server_failure', 1);
    }
  });
}

function main() {
  let options;
  try {
    const config = loadConfig();
    const identity = identityConfig(process.env, config);
    const ownerSetup = process.argv[2] === '--bootstrap-owner'
      ? bootstrapConfig(process.env, config.nodeEnv)
      : undefined;
    if (ownerSetup && !identity) throw new Error('Owner setup requires configured Cognito');
    options = [config, identity, ownerSetup];
  } catch (error) {
    writeLog({ level: 'error', event: 'startup_failed', stage: 'configuration', message: error.message });
    process.exitCode = 1;
    return;
  }
  run(...options);
}

main();
