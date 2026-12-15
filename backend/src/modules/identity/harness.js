const express = require('express');
const { randomBytes } = require('node:crypto');
const { IdentityError, denied } = require('./access');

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

function createHarness(config, provider, login, bootstrap) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const entries = new Map();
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
    for (const [id, value] of entries) {
      if (value.expires <= Date.now()) entries.delete(id);
    }
    const browser = req.get('Cookie')?.match(/(?:^|;\s*)portal_auth_test=([\w-]{43})(?:;|$)/)?.[1];
    res.locals.browser = browser;
    res.locals.entry = entries.get(browser);
    next();
  });

  router.get('/auth', (_req, res) => {
    // Browsers otherwise send Origin: null when submitting these forms.
    res.set('Referrer-Policy', 'same-origin');
    if (!res.locals.entry?.token) return page(res, form('sign-in', 'Sign in with Cognito'));
    const ownerButton = bootstrap ? form('bootstrap', 'Set up the first owner') : '';
    const status = res.locals.entry.proof
      ? '<p>Signed in. Your invitation is pending activation.</p>'
      : '<p>Signed in to the test session.</p><p><a href="/auth/me">Check my portal account</a></p>';
    page(res, status +
      form('email-code', 'Send email verification code') +
      form('verify-email', 'Verify email', '<label>Code <input name="code" inputmode="numeric" pattern="[0-9]{6}" required></label>') +
      ownerButton + form('sign-out', 'Sign out'));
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
    let proof;
    if (req.body && Object.keys(req.body).length) {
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
        lastCodeAt: 0, codeAttempts: 0,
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
        return errorPage(res, 'The requested check could not be completed.', status);
      }
    };
  }

  router.get('/auth/me', sessionAction(async (_req, res, entry) => {
    const result = await fetch(config.origin + '/api/v1/me', {
      headers: { Authorization: 'Bearer ' + entry.token }, redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    res.status(result.status).json(await result.json());
  }));

  router.post('/auth/email-code', sessionAction(async (_req, res, entry) => {
    if (Date.now() - entry.lastCodeAt < 60000) return errorPage(res, 'Wait one minute before sending a new code.', 429);
    entry.lastCodeAt = Date.now();
    const profile = await provider.getUser(entry.token);
    if (profile.sub !== entry.subject) throw denied();
    if (!profile.emailVerified) await provider.sendEmailCode(entry.token);
    return page(res, '<p>Check your inbox if the address still needs verification.</p><a href="/auth">Back</a>');
  }));

  router.post('/auth/verify-email', express.urlencoded({ extended: false, limit: '1kb', parameterLimit: 2 }),
    sessionAction(async (req, res, entry) => {
      if (!/^\d{6}$/.test(req.body?.code ?? '')) return errorPage(res, 'Enter the six-digit code.', 400);
      if (++entry.codeAttempts > 5) return errorPage(res, 'Start a new sign-in to try again.', 429);
      const profile = await provider.getUser(entry.token);
      if (profile.sub !== entry.subject) throw denied();
      if (!profile.emailVerified && !await provider.verifyEmailCode(entry.token, req.body.code)) {
        return errorPage(res, 'The verification code was not accepted.', 400);
      }
      return res.redirect(303, '/auth');
    }));

  if (bootstrap) {
    router.post('/auth/bootstrap', sessionAction(async (_req, res, entry) => {
      await bootstrap(entry.token);
      res.redirect(303, '/auth/me');
    }));
  }

  router.post('/auth/sign-out', sessionAction(async (_req, res, entry) => {
    entries.delete(res.locals.browser);
    res.clearCookie(cookie, cookieOptions);
    try {
      await provider.signOut(entry.token);
    } catch (error) {
      if (!(error instanceof IdentityError) || error.status !== 401) {
        return page(res, '<p>Local sign-in was cleared. Cognito could not confirm session revocation.</p>' +
          `<a href="${login.logoutUrl().replaceAll('&', '&amp;')}">Clear the Cognito browser session</a>`, 503);
      }
    }
    return res.redirect(303, login.logoutUrl());
  }));
  return router;
}

module.exports = { createHarness };
