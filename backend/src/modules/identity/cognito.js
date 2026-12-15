const {
  AdminDisableUserCommand, AdminEnableUserCommand, AdminUserGlobalSignOutCommand,
  GetUserPoolSessionConfigurationCommand, GetUserPoolClientSessionConfigurationCommand,
  AdminCreateUserCommand, AdminGetUserCommand, CognitoIdentityProviderClient, GetUserAuthFactorsCommand, GetUserCommand,
  GetUserAttributeVerificationCodeCommand, GlobalSignOutCommand, ListUsersCommand, VerifyUserAttributeCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { CognitoJwtVerifier } = require('aws-jwt-verify');
const {
  JwtParseError, JwtInvalidClaimError, JwtInvalidSignatureError, KidNotFoundInJwksError,
  JwtWithoutValidKidError, JwtInvalidSignatureAlgorithmError, ParameterValidationError,
} = require('aws-jwt-verify/error');
const { invalid, unavailable } = require('./access');

const userScope = 'aws.cognito.signin.user.admin';

function fromAttributes(attributes = []) {
  const info = Object.fromEntries(attributes.map(({ Name, Value }) => [Name, Value]));
  return {
    sub: info.sub,
    email: info.email,
    emailVerified: info.email_verified === 'true',
    operationId: info['custom:portal_provision_key'],
  };
}

function createCognitoProvider(config, {
  client = new CognitoIdentityProviderClient({ region: config.region, maxAttempts: 1 }),
  verifier = CognitoJwtVerifier.create({
    userPoolId: config.userPoolId, clientId: config.clientId, tokenUse: 'access', scope: config.apiScope,
  }),
} = {}) {
  const send = command => client.send(command, { abortSignal: AbortSignal.timeout(4000) });
  async function sendAsUser(command) {
    try {
      return await send(command);
    } catch (error) {
      if (['NotAuthorizedException', 'UserNotFoundException'].includes(error.name)) throw invalid();
      if (['CodeMismatchException', 'ExpiredCodeException'].includes(error.name)) return { codeRejected: true };
      throw unavailable();
    }
  }
  return {
    async verifyAccessToken(token) {
      let claims;
      try {
        claims = await verifier.verify(token);
      } catch (error) {
        if ([JwtParseError, JwtInvalidClaimError, JwtInvalidSignatureError, KidNotFoundInJwksError,
          JwtWithoutValidKidError, JwtInvalidSignatureAlgorithmError, ParameterValidationError]
          .some(ErrorType => error instanceof ErrorType)) throw invalid();
        throw unavailable();
      }
      const scopes = new Set(claims.scope?.split(' ') ?? []);
      const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!Number.isFinite(claims.exp) || !scopes.has(config.apiScope) || !scopes.has(userScope) ||
          (config.audience && !audience.includes(config.audience))) throw invalid();
      return claims;
    },
    async getUser(accessToken) {
      const result = await sendAsUser(new GetUserCommand({ AccessToken: accessToken }));
      return { ...fromAttributes(result.UserAttributes), username: result.Username };
    },
    async hasTotp(accessToken) {
      const result = await sendAsUser(new GetUserAuthFactorsCommand({ AccessToken: accessToken }));
      return result.ConfiguredUserAuthFactors?.includes('SOFTWARE_TOKEN') === true;
    },
    async sendEmailCode(accessToken) {
      await sendAsUser(new GetUserAttributeVerificationCodeCommand({
        AccessToken: accessToken, AttributeName: 'email',
      }));
    },
    async verifyEmailCode(accessToken, code) {
      const result = await sendAsUser(new VerifyUserAttributeCommand({
        AccessToken: accessToken, AttributeName: 'email', Code: code,
      }));
      return !result.codeRejected;
    },
    async disableUser(subject) {
      await send(new AdminDisableUserCommand({ UserPoolId: config.userPoolId, Username: subject }));
    },
    async enableUser(subject) {
      await send(new AdminEnableUserCommand({ UserPoolId: config.userPoolId, Username: subject }));
    },
    async revokeSessions(subject) {
      await send(new AdminUserGlobalSignOutCommand({ UserPoolId: config.userPoolId, Username: subject }));
    },
    async sessionControlsReady() {
      const UserPoolId = config.userPoolId;
      const ClientId = config.clientId;
      const pool = await send(new GetUserPoolSessionConfigurationCommand({ UserPoolId }));
      const app = await send(new GetUserPoolClientSessionConfigurationCommand({ UserPoolId, ClientId }));
      return pool.UserPoolId === UserPoolId && pool.UserSessionTracking === 'ENABLED' &&
        app.UserPoolId === UserPoolId && app.ClientId === ClientId && app.SSOSession?.MaxValidityMinutes === 0;
    },
    async signOut(accessToken) {
      await sendAsUser(new GlobalSignOutCommand({ AccessToken: accessToken }));
    },
    async createPending({ email, operationId }) {
      const { User } = await send(new AdminCreateUserCommand({
        UserPoolId: config.userPoolId, Username: email, DesiredDeliveryMediums: ['EMAIL'],
        UserAttributes: [{ Name: 'email', Value: email }, { Name: 'custom:portal_provision_key', Value: operationId }],
      }));
      return { ...fromAttributes(User?.Attributes), username: User?.Username };
    },
    async resendWelcome(username) {
      await send(new AdminCreateUserCommand({
        UserPoolId: config.userPoolId, Username: username, DesiredDeliveryMediums: ['EMAIL'], MessageAction: 'RESEND',
      }));
    },
    async findByEmail(email) {
      const Filter = 'email = "' + email.replace(/[\\"]/g, '\\$&') + '"';
      // Two exact matches already make reconciliation ambiguous.
      const matches = [];
      let PaginationToken;
      for (let page = 0; page < 8; page++) {
        const result = await send(new ListUsersCommand({ UserPoolId: config.userPoolId, Filter, PaginationToken }));
        matches.push(...(result.Users ?? []).map(user => fromAttributes(user.Attributes))
          .filter(user => user.email?.toLowerCase() === email && user.sub));
        if (matches.length > 1 || !result.PaginationToken) return matches;
        PaginationToken = result.PaginationToken;
      }
      throw unavailable();
    },
    async getBySubject(subject) {
      try {
        const result = await send(new AdminGetUserCommand({ UserPoolId: config.userPoolId, Username: subject }));
        return { ...fromAttributes(result.UserAttributes), username: result.Username,
          status: result.UserStatus, enabled: result.Enabled };
      } catch (error) {
        if (error.name === 'UserNotFoundException') return undefined;
        throw error;
      }
    },
  };
}

module.exports = { createCognitoProvider, userScope };
