// Separate operator entry point. Never imported by the normal HTTP server.
const { createServer } = require('node:http');
const { once } = require('node:events');
const { fromSSO } = require('@aws-sdk/credential-provider-sso');
const { AdminDeleteSoftwareTokenCommand, CognitoIdentityProviderClient } = require('@aws-sdk/client-cognito-identity-provider');
const { SESv2Client } = require('@aws-sdk/client-sesv2');
const { loadConfig } = require('./config/env');
const { identityConfig } = require('./config/identity');
const { createPool } = require('./db/pool');
const { hasExpectedSchema } = require('./db/readiness');
const { createApp } = require('./app');
const { bootstrapConfig } = require('./modules/identity/bootstrap');
const { createCognitoProvider } = require('./modules/identity/cognito');
const { createSesMailer } = require('./modules/identity/ses');
const { createManagedLogin } = require('./modules/identity/managed-login');
const { createHarness } = require('./modules/identity/harness');
const { ownerRecovery } = require('./modules/identity/owner-recovery');

async function main() {
  const env = process.env;
  const action = process.argv[2];
  const config = loadConfig();
  const identity = identityConfig(env, config);
  const owner = bootstrapConfig(env, config.nodeEnv);
  const profile = env.RECOVERY_SSO_PROFILE?.trim();
  if (!['prepare', 'prove', 'finish'].includes(action) || !identity?.mail ||
      !profile || profile === (env.AWS_PROFILE || 'default') || !env.RECOVERY_EXPECTED_SUB ||
      env.RECOVERY_POOL_ID !== identity.userPoolId) throw new Error();
  const credentials = fromSSO({ profile });
  await credentials();
  const client = new CognitoIdentityProviderClient({ region: identity.region, credentials, maxAttempts: 1 });
  const ses = new SESv2Client({ region: identity.mail.region, credentials, maxAttempts: 1 });
  const pool = createPool({ databaseUrl: owner.databaseUrl, poolMax: 2 }, () => {});
  try {
    const mail = createSesMailer(identity.mail, ses);
    const email = mail.checkRecipient(env.RECOVERY_EMAIL);
    const provider = createCognitoProvider(identity, { client });
    provider.resetTotp = subject => client.send(new AdminDeleteSoftwareTokenCommand({
      UserPoolId: identity.userPoolId, Username: subject,
    }), { abortSignal: AbortSignal.timeout(4000) });
    if (!await hasExpectedSchema(pool)) throw new Error();
    const recovery = ownerRecovery(pool, provider, {
      ...identity, mail, email, subject: env.RECOVERY_EXPECTED_SUB, reference: env.RECOVERY_REFERENCE,
      operatorId: env.RECOVERY_OPERATOR_ID, kind: env.RECOVERY_KIND,
    });
    if (action !== 'prove') {
      console.log(JSON.stringify(await recovery[action]()));
      return;
    }
    const router = createHarness(identity, provider, createManagedLogin(identity), undefined, pool, undefined, recovery);
    const server = createServer(createApp({ router }));
    server.listen(config.port, config.host);
    await once(server, 'listening');
    console.log('Open ' + identity.origin + '/auth for owner verification. This window closes in 15 minutes.');
    const stop = () => server.close();
    const timer = setTimeout(stop, 900000);
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    await once(server, 'close');
    clearTimeout(timer);
  } finally {
    await pool.end();
    client.destroy();
    ses.destroy();
  }
}

main().catch(() => {
  console.error('Owner recovery could not be confirmed. Check the operator record before retrying.');
  process.exitCode = 1;
});
