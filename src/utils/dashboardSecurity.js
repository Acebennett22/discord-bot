// Dashboard request security helpers (2.0.0).
//
// One home for the small pure functions the dashboard's auth hardening
// depends on, so they can be unit-tested without booting the server:
//
// - The client address is ALWAYS the TCP peer (req.socket.remoteAddress).
//   With `trust proxy: 1`, req.ip / req.hostname come from the
//   client-controlled X-Forwarded-For / Host headers — a remote client can
//   send `Host: localhost` or `X-Forwarded-For: 127.0.0.1` and look local
//   (H-15), or rotate the apparent IP per request and defeat the rate
//   limiter and the login lockout (M-17). The socket address cannot be
//   spoofed by the client, so it is the only address these checks trust.
// - CSRF tokens (M-16): one random token per session, sent to the browser
//   in a <meta> tag and in hidden form fields, and required back on every
//   state-changing request (header X-CSRF-Token, or body _csrf).
// - Discord OAuth state (M-15): a random state stored in the session and
//   verified in /callback (login CSRF defence).
const crypto = require('crypto');

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// The TCP peer address, normalised (::ffff:127.0.0.1 -> 127.0.0.1).
// Never req.ip / req.hostname — those are header-derived under trust proxy.
function clientSocketAddress(req) {
  const raw = req.socket?.remoteAddress || req.connection?.remoteAddress || '';
  if (typeof raw !== 'string') return '';
  return raw.startsWith('::ffff:') ? raw.slice('::ffff:'.length) : raw;
}

// True only when the connection itself comes from this machine.
// A remote client sending `Host: localhost` or
// `X-Forwarded-For: 127.0.0.1` does NOT pass: neither header is read.
function isLocalRequest(req) {
  return LOOPBACK.has(clientSocketAddress(req));
}

// --- CSRF (M-16) ---------------------------------------------------------
function ensureCsrfToken(req) {
  if (!req.session) return '';
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

function csrfTokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Express middleware: every state-changing request must carry the
// session's CSRF token (header X-CSRF-Token, or a _csrf body/query field).
// Safe methods (GET/HEAD/OPTIONS) pass through. Install after the
// session middleware so req.session is populated.
function requireCsrf(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const supplied = req.get('x-csrf-token') || req.body?._csrf || req.query?._csrf;
  if (!csrfTokensEqual(req.session?.csrfToken, supplied)) {
    const msg = 'Invalid or missing CSRF token — reload the page and try again.';
    if (req.path.startsWith('/api/') || req.is('application/json')) return res.status(403).json({ error: msg });
    return res.status(403).send(msg);
  }
  return next();
}

// --- Discord OAuth state (M-15) ------------------------------------------
// A fresh random state per login attempt, stored in the session and sent
// to Discord; /callback must see the same value back, or the login is a
// login-CSRF attempt (an attacker completing their own OAuth flow in the
// victim's browser). Single-use: verifyOAuthState deletes it.
function newOAuthState(req) {
  const state = crypto.randomBytes(16).toString('hex');
  if (req.session) req.session.oauthState = state;
  return state;
}

function verifyOAuthState(req, returnedState) {
  const expected = req.session?.oauthState;
  if (req.session) delete req.session.oauthState;
  return csrfTokensEqual(expected, returnedState);
}

// --- Error-log shard filter (L-13) ---------------------------------------
// parseInt('abc') is NaN, which mysql2 would bind as a filter matching
// nothing — the list would silently come back empty. A non-numeric shard
// means "no shard filter", not "shard NaN".
function parseShardFilter(shard) {
  if (shard === undefined || shard === '' || shard === null) return null;
  const n = parseInt(shard, 10);
  return Number.isNaN(n) ? null : n;
}

module.exports = {
  clientSocketAddress,
  isLocalRequest,
  ensureCsrfToken,
  csrfTokensEqual,
  requireCsrf,
  newOAuthState,
  verifyOAuthState,
  parseShardFilter,
};
