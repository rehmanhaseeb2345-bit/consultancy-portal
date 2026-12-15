const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { CognitoJwtVerifier } = require('aws-jwt-verify');
const { identityConfig } = require('../../src/config/identity');
const { createCognitoProvider, userScope } = require('../../src/modules/identity/cognito');
const { createManagedLogin } = require('../../src/modules/identity/managed-login');
const { createSesMailer } = require('../../src/modules/identity/ses');
const { createApp } = require('../../src/app');
const { createApiRouter } = require('../../src/routes/api');
const { createHarness } = require('../../src/modules/identity/harness');

const env = {
  AWS_REGION: 'ap-south-1', COGNITO_USER_POOL_ID: 'ap-south-1_example', COGNITO_APP_CLIENT_ID: 'testclient',
  COGNITO_DOMAIN: 'https://portal-test.auth.ap-south-1.amazoncognito.com',
  AUTH_CALLBACK_URL: 'http://127.0.0.1:3000/auth/callback',
  AUTH_LOGOUT_URL: 'http://127.0.0.1:3000/auth', API_SCOPE: 'portal-api/access',
  OPERATION_HMAC_KEY: '21'.repeat(32),
};
const serverSettings = { host: '127.0.0.1', port: 3000 };
const config = identityConfig(env, serverSettings);

test('identity settings pin the pool region, callback host and provider domain', () => {
  assert.equal(identityConfig({}, serverSettings), null);
  for (const override of [
    { AUTH_CALLBACK_URL: 'http://127.0.0.1:3001/auth/callback' },
    { AWS_REGION: 'eu-west-2' },
    { COGNITO_DOMAIN: 'https://example.test' },
    { AUTH_LOGOUT_URL: 'http://127.0.0.1:3000/auth?next=elsewhere' },
    { COGNITO_APP_CLIENT_ID: '' },
    { OPERATION_HMAC_KEY: 'invalid' },
  ]) assert.throws(() => identityConfig({ ...env, ...override }, serverSettings));
});

test('managed sign-in uses a public code flow with fresh state, nonce and PKCE', async () => {
  const login = createManagedLogin(config);
  const flow = await login.begin();
  const next = await login.begin();
  const url = new URL(flow.url);
  assert.equal(url.origin, config.domain);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), config.callbackUrl);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('prompt'), 'login');
  assert.equal(url.searchParams.get('nonce'), flow.nonce);
  assert.equal(url.searchParams.get('state'), flow.state);
  assert.notEqual(flow.state, next.state);
  assert.notEqual(flow.nonce, next.nonce);
  assert.notEqual(flow.verifier, next.verifier);
  await assert.rejects(login.exchange('?state=wrong&code=unusable', flow),
    error => /state/i.test(error.cause?.message));
});

test('the access verifier rejects the wrong kind, expiry, issuer, scope, audience and signature', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), use: 'sig', alg: 'RS256', kid: 'unit-key' };
  const verifier = CognitoJwtVerifier.create({
    userPoolId: config.userPoolId, clientId: config.clientId, tokenUse: 'access',
  });
  verifier.cacheJwks({ keys: [jwk] });
  const audience = 'https://portal.example.test';
  const provider = createCognitoProvider({ ...config, audience }, { client: {}, verifier });
  const exp = Math.floor(Date.now() / 1000) + 600;
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const jwt = overrides => {
    const input = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode({
      sub: 'fake-subject', token_use: 'access', iss: config.issuer, client_id: config.clientId, aud: audience,
      scope: config.apiScope + ' ' + userScope, exp, ...overrides,
    });
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  };
  assert.equal((await provider.verifyAccessToken(jwt())).sub, 'fake-subject');
  for (const overrides of [
    { token_use: 'id' }, { exp: exp - 900 }, { exp: undefined }, { iss: 'https://wrong.example.test' },
    { scope: config.apiScope }, { scope: userScope }, { aud: 'https://other.example.test' },
    { client_id: 'wrongclient' },
  ]) await assert.rejects(provider.verifyAccessToken(jwt(overrides)), { status: 401 });
  await assert.rejects(provider.verifyAccessToken(jwt().split('.').slice(0, 2).join('.') + '.AAAAAAAA'), { status: 401 });
});

test('the live Cognito lookup maps identity fields and distinguishes rejected sessions from outages', async () => {
  let failure;
  let configuredFactors = ['PASSWORD', 'SOFTWARE_TOKEN'];
  const provider = createCognitoProvider(config, {
    verifier: {}, client: { async send(command) {
      assert.deepEqual(command.input, { AccessToken: 'identity-token' });
      if (failure) throw { name: failure };
      if (command.constructor.name === 'GetUserAuthFactorsCommand') {
        return { ConfiguredUserAuthFactors: configuredFactors };
      }
      return { Username: 'opaque', UserAttributes: [
        { Name: 'sub', Value: 'subject' }, { Name: 'email_verified', Value: 'true' },
      ] };
    } },
  });
  assert.equal((await provider.getUser('identity-token')).emailVerified, true);
  assert.equal(await provider.hasTotp('identity-token'), true);
  configuredFactors = ['PASSWORD'];
  assert.equal(await provider.hasTotp('identity-token'), false);
  failure = 'NotAuthorizedException';
  await assert.rejects(provider.getUser('identity-token'), { status: 401 });
  await assert.rejects(provider.hasTotp('identity-token'), { status: 401 });
  failure = 'TimeoutError';
  await assert.rejects(provider.getUser('identity-token'), { status: 503 });
  await assert.rejects(provider.hasTotp('identity-token'), { status: 503 });
});

test('invitation settings pin the activation link and restrict development recipients', () => {
  const settings = { ...env, SES_REGION: env.AWS_REGION, IDENTITY_FROM_EMAIL: 'from@example.test',
    INVITE_BASE_URL: 'http://127.0.0.1:3000/auth/activate' };
  assert.deepEqual(identityConfig(settings, serverSettings).mail.allowedRecipients, ['from@example.test']);
  assert.throws(() => identityConfig({ ...settings, INVITE_ALLOWED_RECIPIENTS: 'broken' }, serverSettings));
  assert.throws(() => identityConfig({ ...settings, INVITE_BASE_URL: 'http://127.0.0.1:3001/auth/activate' }, serverSettings));
});

test('Cognito invitation creation binds the operation and only an explicit resend requests a new welcome', async () => {
  const requests = [];
  const provider = createCognitoProvider(config, {
    verifier: {}, client: { async send(command) {
      requests.push(command.input);
      return { User: { Username: 'opaque', Attributes: [
        { Name: 'sub', Value: 'subject' }, ...(command.input.UserAttributes ?? []),
      ] } };
    } },
  });
  const result = await provider.createPending({ email: 'person@example.test', operationId: 'marker' });
  assert.equal(result.operationId, 'marker');
  assert.equal(result.emailVerified, false);
  assert.equal(requests[0].MessageAction, undefined);
  assert.deepEqual(requests[0].DesiredDeliveryMediums, ['EMAIL']);
  await provider.resendWelcome(result.username);
  assert.equal(requests[1].MessageAction, 'RESEND');
  assert.equal(requests[1].Username, 'opaque');
  assert.equal(requests[1].UserAttributes, undefined);
});

test('account administration uses the bound pool and requires tracked sessions without silent reuse', async () => {
  const commands = [];
  let tracking = 'ENABLED';
  let minutes = 0;
  const provider = createCognitoProvider(config, { verifier: {}, client: {
    async send(command) {
      commands.push([command.constructor.name, command.input]);
      return { ...command.input, UserSessionTracking: tracking, SSOSession: { MaxValidityMinutes: minutes } };
    },
  } });
  const input = { UserPoolId: config.userPoolId, Username: 'bound-sub' };
  await provider.disableUser('bound-sub');
  await provider.revokeSessions('bound-sub');
  await provider.enableUser('bound-sub');
  assert.deepEqual(commands, [
    ['AdminDisableUserCommand', input], ['AdminUserGlobalSignOutCommand', input], ['AdminEnableUserCommand', input],
  ]);
  assert.equal(await provider.sessionControlsReady(), true);
  minutes = 60;
  assert.equal(await provider.sessionControlsReady(), false);
  minutes = 0;
  tracking = 'DISABLED';
  assert.equal(await provider.sessionControlsReady(), false);
});

test('SES adapter limits recipients and puts invitation proof in a fragment', async () => {
  let request;
  const mail = createSesMailer({ region: 'ap-south-1', from: 'from@example.test',
    inviteBaseUrl: 'http://127.0.0.1:3000/auth/activate', allowedRecipients: ['test@example.test'] },
  { async send(command) { request = command.input; } });
  await assert.rejects(mail.sendActivation({ email: 'other@example.test' }), { status: 403 });
  assert.equal(request, undefined);
  await mail.sendActivation({ email: 'test@example.test', invitationId: 'test-id', secret: 'example-proof' });
  assert.deepEqual(request.Destination.ToAddresses, ['test@example.test']);
  const link = new URL(request.Content.Simple.Body.Text.Data.split('\n').at(-1));
  assert.equal(link.search, '');
  assert.equal(new URLSearchParams(link.hash.slice(1)).get('secret'), 'example-proof');
});

test('recovery mail uses only the configured development inbox and a separate message', async () => {
  const requests = [];
  const mail = createSesMailer({ region: 'eu-north-1', from: 'from@example.test',
    inviteBaseUrl: 'http://127.0.0.1:3000/auth/activate', allowedRecipients: ['owner@example.test'] },
  { async send(command) { requests.push(command.input); } });
  await assert.rejects(mail.sendRecoveryProof('different@example.test', 'example'), { status: 403 });
  await mail.sendRecoveryProof('owner@example.test', 'fictional-code');
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].Destination.ToAddresses, ['owner@example.test']);
  assert.match(requests[0].Content.Simple.Body.Text.Data, /fictional-code/);
  assert.doesNotMatch(requests[0].Content.Simple.Body.Text.Data, /http/);
});

test('the browser harness reaches the bearer-only account route without exposing tokens', async t => {
  let accountState = 'enabled';
  const pool = { async query(statement) {
    if (statement.includes('LEFT JOIN')) return { rows: [{ account_id: 'first', role: 'owner',
      display_name: 'Test Owner', client_id: null }] };
    return { rows: accountState === 'unknown' ? [] : [{ account_id: 'first', auth_subject: 'test-sub',
      role: 'owner', access_state: accountState, activated_at: accountState === 'pending' ? null : new Date() }] };
  } };
  let revoked = false;
  const provider = {
    async verifyAccessToken() { return { sub: 'test-sub', exp: Math.floor(Date.now() / 1000) + 120 }; },
    async getUser() { return { sub: 'test-sub', emailVerified: true }; },
    async signOut() { revoked = true; },
  };
  const router = createApiRouter(pool, provider);
  const server = createServer(createApp({ router })).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const trusted = { Origin: base };
  const request = (path, options = {}) => fetch(base + path, { redirect: 'manual', ...options });
  router.use(createHarness({ origin: base, domain: config.domain }, provider, {
    async begin() { return { url: config.domain + '/oauth2/authorize', state: 'test-state' }; },
    async exchange(query, flow) {
      assert.equal(new URLSearchParams(query).get('state'), flow.state);
      return { access_token: 'keep-private', claims: () => ({ sub: 'test-sub' }) };
    },
    logoutUrl() { return config.domain + '/logout'; },
  }, undefined, pool));
  const cookie = response => response.headers.getSetCookie().at(-1).split(';')[0];
  assert.equal((await request('/api/v1/me')).status, 401);
  for (const state of ['unknown', 'disabled', 'pending']) {
    accountState = state;
    assert.equal((await request('/api/v1/me', { headers: { Authorization: 'Bearer sample' } })).status, 403);
  }
  accountState = 'enabled';
  const formPage = await request('/auth');
  assert.equal(formPage.headers.get('referrer-policy'), 'same-origin');
  assert.match(await formPage.text(), /auth\/recovery/);
  const recovery = await (await request('/auth/recovery')).text();
  assert.match(recovery, /Continue to Cognito/);
  assert.doesNotMatch(recovery, /<input|type="password"/);
  const direct = await request('/auth/sign-in');
  assert.equal(direct.status, 303);
  assert.equal(direct.headers.get('location'), base + '/auth');
  assert.equal(direct.headers.get('set-cookie'), null);
  const preview = await request('/auth/sign-in', { method: 'POST', headers: { Origin: 'http://untrusted.test' } });
  assert.equal(preview.status, 403);
  assert.match(await preview.text(), /Open sign-in page/);
  assert.ok(!preview.headers.get('set-cookie'));
  const unknownOrigin = await request('/auth/sign-in', { method: 'POST', headers: { Origin: 'null' } });
  assert.equal(unknownOrigin.status, 403);
  const landing = await request('/auth/activate');
  assert.match(await landing.text(), /history.replaceState/);
  assert.match(landing.headers.get('content-security-policy'), /script-src 'nonce-/);
  const submit = secret => request('/auth/sign-in', { method: 'POST', headers: trusted,
    body: new URLSearchParams({ invitation: '00000000-0000-4000-8000-000000000001', secret }) });
  assert.equal((await submit('invalid')).status, 400);
  const proof = 'A'.repeat(43);
  const start = await submit(proof);
  assert.ok(!start.headers.get('location').includes(proof));
  assert.equal(start.status, 303);
  const callback = await request('/auth/callback?code=example&state=test-state', { headers: { Cookie: cookie(start) } });
  assert.equal(callback.headers.get('location'), '/auth');
  assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await request('/auth/callback?code=example&state=test-state', { headers: { Cookie: cookie(start) } })).status, 400);
  const headers = { ...trusted, Cookie: cookie(callback) };
  const signedIn = await (await request('/auth', { headers })).text();
  assert.match(signedIn, /pending activation/);
  assert.ok(!signedIn.includes(proof));
  const me = await request('/auth/me', { headers });
  assert.equal(me.status, 200);
  assert.equal(me.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await me.json(), { account_id: 'first', role: 'owner', display_name: 'Test Owner', client_id: null });
  assert.equal((await request('/auth/bootstrap', { method: 'POST', headers })).status, 404);
  for (const endpoint of ['mailbox', 'prove']) {
    assert.equal((await request('/auth/' + endpoint, { method: 'POST', headers })).status, 404);
  }
  assert.equal((await request('/auth/sign-out', { method: 'POST', headers })).headers.get('location'), config.domain + '/logout');
  assert.equal(revoked, true);
  assert.equal((await request('/auth/me', { headers })).status, 401);
});
