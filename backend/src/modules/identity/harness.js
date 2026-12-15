const express = require('express');
const { randomBytes } = require('node:crypto');
const { IdentityError, checkSession, denied, liveProfile } = require('./access');

const ticket = () => randomBytes(32).toString('base64url');
const cookie = 'portal_auth_test';
const cookieOptions = { httpOnly: true, sameSite: 'lax', path: '/auth' };
const form = (action, label, content = '') =>
  `<form method="post" action="/auth/${action}">${content}<button>${label}</button></form>`;

function page(res, body, status = 200) {
  res.status(status).type('html').send(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Portal sign-in test</title><main><h1>Portal sign-in test</h1>${body}</main></html>`);
}

function createHarness(config, provider, login, bootstrap, pool, ownerSubject, recovery) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const entries = new Map();
  let loginWindow = 0;
  let loginAttempts = 0;
  const verificationLimits = new Map();
  const signInPage = new URL('/auth', config.origin);
  const host = signInPage.host;
  const errorPage = (res, message, status) => page(res, `<p>${message}</p><a href="/auth">Back</a>`, status);

  router.use('/auth', (req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'none'; form-action 'self' ${config.domain}; base-uri 'none'; frame-ancestors 'none'`,
    });
    if (req.get('Host') !== host || (req.method === 'POST' && req.get('Origin') !== config.origin)) {
      return page(res, '<p>Open the sign-in page in your regular browser.</p>' +
        `<p><a href="${signInPage.href}" target="_blank" rel="noopener noreferrer">Open sign-in page</a></p>`, 403);
    }
    if (recovery && !['/auth', '/auth/sign-in', '/auth/callback', '/auth/email-code', '/auth/verify-email',
      '/auth/mailbox', '/auth/prove'].includes(req.path === '/' ? '/auth' : '/auth' + req.path)) {
      return errorPage(res, 'Only owner verification is available here.', 404);
    }
    for (const [id, value] of entries) {
      if (value.expires <= Date.now()) entries.delete(id);
    }
    for (const [subject, limit] of verificationLimits) {
      if (limit.until <= Date.now()) verificationLimits.delete(subject);
    }
    const browser = req.get('Cookie')?.match(/(?:^|;\s*)portal_auth_test=([\w-]{43})(?:;|$)/)?.[1];
    res.locals.browser = browser;
    res.locals.entry = entries.get(browser);
    next();
  });

  router.get('/auth', (_req, res) => {
    // Browsers otherwise send Origin: null when submitting these forms.
    res.set('Referrer-Policy', 'same-origin');
    if (recovery) {
      if (!res.locals.entry?.token) return page(res, '<h2>Owner verification</h2>' + form('sign-in', 'Sign in with Cognito'));
      return page(res, '<h2>Verify the owner while access is suspended</h2>' +
        '<p>For a replacement login, verify the email with Cognito first.</p>' +
        form('email-code', 'Request Cognito code') +
        form('verify-email', 'Verify email', '<label>Six-digit code <input name="code" required></label>') +
        '<p>Then request a separate recovery code and paste it here. Do not share it.</p>' +
        form('mailbox', 'Send recovery code') +
        form('prove', 'Confirm recovery', '<label>Recovery code <input name="code" autocomplete="off" required></label>'));
    }
    if (!res.locals.entry?.token) return page(res, form('sign-in', 'Sign in with Cognito') +
      '<p><a href="/auth/recovery">Forgot your password?</a></p>');
    const entry = res.locals.entry;
    const ownerButton = bootstrap && entry.subject === ownerSubject && !entry.proof ? form('bootstrap', 'Set up the first owner') : '';
    if (entry.activated) return page(res, '<p>Your account is active.</p>' +
      '<a href="/auth/me">View my account</a>' + form('sign-out', 'Sign out on all devices'));
    const status = entry.proof
      ? '<p>Signed in. Your invitation is pending activation.</p>' +
        '<p>If your email is already verified, you can activate now. Otherwise request a code below first.</p>' +
        form('redeem', 'Activate my account')
      : '<p>Signed in to the test session.</p><p><a href="/auth/me">Check my portal account</a></p>';
    page(res, status +
      form('email-code', 'Send email verification code') +
      form('verify-email', 'Verify email', '<label>Code <input name="code" inputmode="numeric" pattern="[0-9]{6}" required></label>') +
      ownerButton + form('sign-out', 'Sign out on all devices'));
  });

  router.get('/auth/recovery', (_req, res) => {
    res.set('Referrer-Policy', 'same-origin');
    return page(res, '<h2>Reset your password</h2>' +
      '<p>Continue to Cognito and choose <strong>Forgot your password?</strong> on the sign-in screen.</p>' +
      '<p>Use your verified email. Enter the reset code and new password on Cognito only. Then sign in again.</p>' +
      '<p>If you lost your authenticator, contact the recovery operator. A password reset cannot restore suspended access.</p>' +
      form('sign-in', 'Continue to Cognito') + '<p><a href="/auth">Back</a></p>');
  });

  router.get('/auth/activate', (_req, res) => {
    const nonce = ticket();
    res.set('Referrer-Policy', 'same-origin');
    res.set('Content-Security-Policy',
      `default-src 'none'; script-src 'nonce-${nonce}'; form-action 'self' ${config.domain}; base-uri 'none'; frame-ancestors 'none'`);
    page(res, `<p id="message">Open the full link from your invitation email.</p>
      <form method="post" action="/auth/sign-in" hidden>
        <input type="hidden" name="invitation"><input type="hidden" name="secret">
        <button>Sign in to continue</button>
      </form>
      <script nonce="${nonce}">
        const link = new URLSearchParams(location.hash.slice(1));
        history.replaceState(null, '', '/auth/activate');
        if (link.get('invitation') && link.get('secret')) {
          const form = document.forms[0];
          form.elements.invitation.value = link.get('invitation');
          form.elements.secret.value = link.get('secret');
          form.hidden = false;
          document.getElementById('message').textContent = 'Sign in with the email address that received this invitation.';
        }
      </script>`);
  });

  router.get('/auth/sign-in', (_req, res) => res.redirect(303, signInPage.href));

  const signInForm = express.urlencoded({ extended: false, limit: '1kb', parameterLimit: 2 });
  router.post('/auth/sign-in', signInForm, async (req, res) => {
    if (Date.now() >= loginWindow) {
      loginWindow = Date.now() + 60000;
      loginAttempts = 0;
    }
    if (++loginAttempts > 20) return errorPage(res, 'Too many sign-in attempts. Wait a minute.', 429);
    let proof;
    if (req.body && Object.keys(req.body).length) {
      if (recovery) return errorPage(res, 'Use the recovery sign-in page.', 400);
      const { invitation, secret } = req.body;
      if (typeof invitation !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invitation) ||
          typeof secret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(secret)) {
        return errorPage(res, 'Open the full link from your invitation email.', 400);
      }
      proof = { invitation, secret };
    }
    if (entries.size >= 64) return errorPage(res, 'Too many sign-in sessions. Try again shortly.', 429);
    const flow = await login.begin();
    entries.delete(res.locals.browser);
    const id = ticket();
    entries.set(id, { flow, proof, expires: Date.now() + 300000 });
    res.cookie(cookie, id, { ...cookieOptions, maxAge: 300000 });
    res.redirect(303, flow.url);
  });

  router.get('/auth/callback', async (req, res) => {
    const { browser, entry } = res.locals;
    entries.delete(browser);
    res.clearCookie(cookie, cookieOptions);
    if (!entry?.flow) return errorPage(res, 'Start a new sign-in from the test page.', 400);
    try {
      const response = await login.exchange(new URL(req.originalUrl, config.origin).search, entry.flow);
      const profile = await provider.verifyAccessToken(response.access_token);
      if (response.claims()?.sub !== profile.sub) throw denied();
      const lifetime = Math.min(600000, profile.exp * 1000 - Date.now());
      if (!(lifetime > 0)) throw denied();
      const id = ticket();
      entries.set(id, {
        proof: entry.proof, token: response.access_token, subject: profile.sub, expires: Date.now() + lifetime,
      });
      res.cookie(cookie, id, { ...cookieOptions, maxAge: lifetime });
      return res.redirect(303, '/auth');
    } catch (error) {
      return errorPage(res, 'Sign-in could not be completed. Start again from the test page.',
        error instanceof IdentityError && error.status === 503 ? 503 : 400);
    }
  });

  function sessionAction(action) {
    return async (req, res) => {
      const entry = res.locals.entry;
      if (!entry?.token) return errorPage(res, 'Sign in to continue.', 401);
      try {
        return await action(req, res, entry);
      } catch (error) {
        const status = error instanceof IdentityError ? error.status : 503;
        return errorPage(res, status === 429 ? 'Too many attempts. Wait before trying again.' :
          'The requested check could not be completed. Try again shortly.', status);
      }
    };
  }

  router.get('/auth/me', sessionAction(async (_req, res, entry) => {
    const result = await fetch(config.origin + '/api/v1/me', {
      headers: { Authorization: 'Bearer ' + entry.token }, redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    res.status(result.status).json(await result.json());
  }));

  router.post('/auth/redeem', sessionAction(async (_req, res, entry) => {
    if (!entry.proof) return errorPage(res, 'Open the full link from your invitation email.', 400);
    const { invitation, secret } = entry.proof;
    const response = await fetch(config.origin + '/api/v1/invitations/' + invitation + '/redeem', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + entry.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret }),
    });
    const result = await response.json();
    if (response.ok && ['activated', 'already_completed'].includes(result.status)) {
      delete entry.proof;
      entry.activated = true;
      return res.redirect(303, '/auth');
    }
    const message = result.error?.code === 'EMAIL_UNVERIFIED' ? 'Verify your email first. Go back to request a code.'
      : response.status === 409 ? 'This link is outside its valid time. Request a new invitation.'
      : response.status === 429 ? 'Too many attempts. Try again in a minute.'
      : response.status >= 500 ? 'Activation could not be confirmed. Go back and try again.'
      : 'Use the latest invitation and sign in with the account that received it.';
    return errorPage(res, message, response.status);
  }));

  async function verificationProfile(entry, sending) {
    const now = Date.now();
    const limit = verificationLimits.get(entry.subject) ?? { until: now + 600000, requests: 0, lastSent: 0, attempts: 0 };
    verificationLimits.set(entry.subject, limit);
    if (++limit.requests > 15 || (sending ? now - limit.lastSent < 60000 : ++limit.attempts > 5)) {
      throw new IdentityError(429, 'RATE_LIMITED', 'Wait before trying again');
    }
    if (sending) limit.lastSent = now;
    if (recovery) return recovery.proofSession(entry.token, false);
    const profile = await liveProfile(provider, 'Bearer ' + entry.token);
    if (profile.sub !== entry.subject) throw denied();
    const { rows: [account] } = await pool.query(
      'SELECT access_state, activated_at, reauth_after FROM portal.account WHERE auth_subject = $1', [entry.subject]);
    // Only the explicitly configured first owner can verify before a local account exists.
    if (!account ? !(bootstrap && entry.subject === ownerSubject && !entry.proof)
      : account.access_state !== 'enabled' || account.activated_at !== null) throw denied();
    if (account) checkSession(account, profile.authTime);
    return profile;
  }

  router.post('/auth/email-code', sessionAction(async (_req, res, entry) => {
    const profile = await verificationProfile(entry, true);
    if (!profile.emailVerified) await provider.sendEmailCode(entry.token);
    return page(res, '<p>' + (profile.emailVerified ? 'Email already verified.' : 'Check your inbox for the code.') +
      '</p><a href="/auth">Back</a>');
  }));

  router.post('/auth/verify-email', express.urlencoded({ extended: false, limit: '1kb', parameterLimit: 2 }),
    sessionAction(async (req, res, entry) => {
      const code = req.body?.code;
      if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) return errorPage(res, 'Enter the six-digit code.', 400);
      const profile = await verificationProfile(entry, false);
      if (!profile.emailVerified) {
        if (!await provider.verifyEmailCode(entry.token, code)) {
          return errorPage(res, 'The verification code was not accepted.', 400);
        }
        const current = await provider.getUser(entry.token);
        if (current.sub !== entry.subject || current.emailVerified !== true) {
          return errorPage(res, 'Email verification could not be confirmed. Try again.', 403);
        }
      }
      return res.redirect(303, '/auth');
    }));

  if (recovery) {
    router.post('/auth/mailbox', sessionAction(async (_req, res, entry) => {
      await recovery.sendProof(entry.token);
      res.redirect(303, '/auth');
    }));
    router.post('/auth/prove', express.urlencoded({ extended: false, limit: '1kb', parameterLimit: 1 }),
      sessionAction(async (req, res, entry) => {
        await recovery.prove(entry.token, req.body?.code);
        entries.clear();
        res.clearCookie(cookie, cookieOptions);
        return page(res, '<p>Verification recorded. Access stays suspended until the operator completes recovery.</p>');
      }));
  }

  if (bootstrap) {
    router.post('/auth/bootstrap', sessionAction(async (_req, res, entry) => {
      await bootstrap(entry.token);
      res.redirect(303, '/auth/me');
    }));
  }

  router.post('/auth/sign-out', async (_req, res) => {
    const { entry, browser } = res.locals;
    entries.delete(browser);
    res.clearCookie(cookie, cookieOptions);
    if (!entry?.token) return res.redirect(303, login.logoutUrl());
    // Clear every local test session for this identity, even during a provider outage.
    for (const [id, other] of entries) {
      if (other.subject === entry.subject) entries.delete(id);
    }
    let confirmed = true;
    try {
      await pool.query('UPDATE portal.account SET reauth_after=clock_timestamp() WHERE auth_subject=$1',
        [entry.subject]);
    } catch {
      confirmed = false;
    }
    try {
      await provider.signOut(entry.token);
    } catch {
      confirmed = false;
    }
    if (!confirmed) {
      return page(res, '<p>This local session is closed. Sign-out on all devices could not be confirmed.</p>' +
        `<a href="${login.logoutUrl().replaceAll('&', '&amp;')}">Clear the Cognito browser session</a>`, 503);
    }
    return res.redirect(303, login.logoutUrl());
  });
  return router;
}

module.exports = { createHarness };
