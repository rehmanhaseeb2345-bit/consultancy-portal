const oidc = require('openid-client');
const { userScope } = require('./cognito');

function createManagedLogin(config) {
  const oidcConfig = new oidc.Configuration({
    issuer: config.issuer,
    authorization_endpoint: config.domain + '/oauth2/authorize',
    token_endpoint: config.domain + '/oauth2/token',
    jwks_uri: config.issuer + '/.well-known/jwks.json',
    id_token_signing_alg_values_supported: ['RS256'],
    code_challenge_methods_supported: ['S256'],
  }, config.clientId, { token_endpoint_auth_method: 'none' }, oidc.None());
  oidcConfig.timeout = 5;
  oidc.enableNonRepudiationChecks(oidcConfig);
  return {
    async begin() {
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const verifier = oidc.randomPKCECodeVerifier();
      const url = oidc.buildAuthorizationUrl(oidcConfig, {
        redirect_uri: config.callbackUrl,
        response_type: 'code',
        prompt: 'login',
        scope: ['openid', 'email', userScope, config.apiScope].join(' '),
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
        state,
        nonce,
        ...(config.audience ? { resource: config.audience } : {}),
      });
      return { url: url.href, state, nonce, verifier };
    },
    async exchange(query, { state, nonce, verifier }) {
      const callback = new URL(config.callbackUrl);
      callback.search = query;
      return oidc.authorizationCodeGrant(oidcConfig, callback, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true,
      });
    },
    logoutUrl() {
      const url = new URL('/logout', config.domain);
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('logout_uri', config.logoutUrl);
      return url.href;
    },
  };
}

module.exports = { createManagedLogin };
