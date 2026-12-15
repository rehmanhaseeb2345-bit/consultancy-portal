const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
const { canonicalEmail, denied } = require('./access');

function createSesMailer({ region, from, inviteBaseUrl, allowedRecipients },
  client = new SESv2Client({ region, maxAttempts: 1 })) {
  const sendFrom = canonicalEmail(from);
  const base = new URL(inviteBaseUrl);
  const allowed = new Set(allowedRecipients.map(canonicalEmail));
  if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) ||
      base.username || base.password || base.search || base.hash || !allowed.size) {
    throw new Error('Development activation email requires a loopback URL and an allowed recipient list');
  }
  function checkRecipient(email) {
    const recipient = canonicalEmail(email);
    if (!allowed.has(recipient)) throw denied();
    return recipient;
  }
  return {
    checkRecipient,
    async sendRecoveryProof(email, code) {
      await client.send(new SendEmailCommand({
        FromEmailAddress: sendFrom,
        Destination: { ToAddresses: [checkRecipient(email)] },
        Content: { Simple: {
          Subject: { Data: 'Portal owner recovery verification' },
          Body: { Text: { Data: 'Enter this code only in the local recovery window. It expires in five minutes.\n\n' + code } },
        } },
      }), { abortSignal: AbortSignal.timeout(4000) });
    },
    async sendActivation({ email, invitationId, secret }) {
      const recipient = checkRecipient(email);
      const url = new URL(base);
      url.hash = new URLSearchParams({ invitation: invitationId, secret }).toString();
      await client.send(new SendEmailCommand({
        FromEmailAddress: sendFrom,
        Destination: { ToAddresses: [recipient] },
        Content: { Simple: {
          Subject: { Data: 'Activate your portal test account' },
          Body: { Text: { Data: 'Open the activation link to continue.\n\n' + url.href } },
        } },
      }), { abortSignal: AbortSignal.timeout(4000) });
    },
  };
}

module.exports = { createSesMailer };
