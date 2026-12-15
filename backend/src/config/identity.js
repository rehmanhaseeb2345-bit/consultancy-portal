const { canonicalEmail } = require('../modules/identity/access');

function required(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(name + ' is required for Cognito');
  return value;
}

function identityConfig(env, { host, port }) {
  const names = ['COGNITO_USER_POOL_ID', 'COGNITO_APP_CLIENT_ID', 'COGNITO_DOMAIN',
    'AUTH_CALLBACK_URL', 'AUTH_LOGOUT_URL', 'API_SCOPE'];
  if (!names.some(name => env[name]?.trim())) return null;

  const region = required(env, 'AWS_REGION');
  const userPoolId = required(env, 'COGNITO_USER_POOL_ID');
  const clientId = required(env, 'COGNITO_APP_CLIENT_ID');
  const domain = new URL(required(env, 'COGNITO_DOMAIN'));
  const apiScope = required(env, 'API_SCOPE');
  const operationKey = required(env, 'OPERATION_HMAC_KEY');
  const localHost = host.includes(':') ? '[' + host + ']' : host;
  const origin = new URL(`http://${localHost}:${port}`).origin;
  const callbackUrl = required(env, 'AUTH_CALLBACK_URL');
  const logoutUrl = required(env, 'AUTH_LOGOUT_URL');
  const domainSuffix = `.auth.${region}.amazoncognito.com`;
  if (!/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(region) || !userPoolId.startsWith(region + '_') ||
      !/^[-\w]+_[\w]+$/.test(userPoolId) || !/^[a-zA-Z0-9]+$/.test(clientId) ||
      domain.protocol !== 'https:' || domain.href !== domain.origin + '/' ||
      !domain.hostname.endsWith(domainSuffix) || domain.hostname.slice(0, -domainSuffix.length).includes('.') ||
      !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(apiScope) ||
      callbackUrl !== origin + '/auth/callback' || logoutUrl !== origin + '/auth') {
    throw new Error('Cognito settings must match the configured region, pool, domain and loopback URLs');
  }
  if (env.API_RESOURCE_AUDIENCE && new URL(env.API_RESOURCE_AUDIENCE).protocol !== 'https:') {
    throw new Error('API_RESOURCE_AUDIENCE must be HTTPS');
  }
  if (!/^[a-fA-F0-9]{64}$/.test(operationKey)) {
    throw new Error('OPERATION_HMAC_KEY must contain 32 bytes encoded as hexadecimal');
  }
  let mail;
  if (env.IDENTITY_FROM_EMAIL || env.INVITE_BASE_URL || env.INVITE_ALLOWED_RECIPIENTS) {
    const inviteBaseUrl = required(env, 'INVITE_BASE_URL');
    if (inviteBaseUrl !== origin + '/auth/activate') throw new Error('Invalid local invitation URL');
    const from = canonicalEmail(required(env, 'IDENTITY_FROM_EMAIL'));
    const allowedRecipients = (env.INVITE_ALLOWED_RECIPIENTS ?? from).split(',').map(canonicalEmail);
    mail = { region: required(env, 'SES_REGION'), from, inviteBaseUrl, allowedRecipients };
  }
  return {
    mail,
    region, userPoolId, clientId, domain: domain.origin, apiScope,
    operationKey: Buffer.from(operationKey, 'hex'),
    audience: env.API_RESOURCE_AUDIENCE?.trim() || undefined,
    issuer: `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`,
    origin, callbackUrl, logoutUrl,
  };
}

module.exports = { identityConfig };
