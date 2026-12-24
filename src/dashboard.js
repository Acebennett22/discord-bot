// Web dashboard (Dyno-style): Discord OAuth2 login, per-server settings pages.
// Runs SEPARATELY from the bot:  npm run dashboard   (default http://localhost:3010)
// Reads/writes the same MySQL guild_settings / streamers / tickets tables the
// bot uses — the bot picks up dashboard changes within 60s (guildSettings TTL).
// SECURITY: never put the bot token or DB password in frontend code or any API
// response. Settings are only shown for guilds where the logged-in user has
// Manage Guild AND the bot is a member.
// Setup-wizard mode: the dashboard must start even when config.json still
// has placeholder token/clientId, so the wizard can collect them. The bot
// itself never sets this flag and still refuses placeholders.
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit'); // named export — default export is deprecated
const axios = require('axios');
const config = require('./utils/config');
const db = require('./utils/database');
const { getGuildSettings, setGuildSettings } = require('./utils/guildSettings');
const staffUtils = require('./utils/staff');
const localAccounts = require('./utils/localAccounts');
const { staffFlag, requireStaff, requireStaffWrite, requireAdmin, requireOwner, actorId, getLocalAccount, canManageAccounts, handleLocalLogin, createAccountApi, setAccountRoleApi, setAccountStatusApi, resetAccountPasswordApi, deleteAccountApi } = require('./utils/dashboardAuth');
const { resolveUserLabels, resolveGuildMemberLabels } = require('./utils/userLabels');
const { parseJsonArray, parseJsonObject } = require('./utils/jsonColumns');
const { createSessionStore, SESSION_MAX_AGE_MS } = require('./utils/sessionStore');
const errorLogger = require('./utils/errorLogger');
const { runBackup, retentionDays, BACKUP_DIR } = require('../scripts/backup-db');
const { FEATURES, setToggle } = require('./utils/featureToggles');
const { validateTemplate } = require('./utils/liveChannelTemplate');
const { fetchBotHealth } = require('./utils/botHealth');
const { formatErrorContext } = require('./utils/formatErrorContext');
const { healthPort } = require('./utils/healthServer');
const { clientSocketAddress, isLocalRequest, ensureCsrfToken, requireCsrf, newOAuthState, verifyOAuthState, parseShardFilter } = require('./utils/dashboardSecurity');
const blacklist = require('./utils/blacklist');
const { formatUptime } = require('./utils/time');
const featureSuggestions = require('./utils/featureSuggestions');
const scheduledMessagesUtil = require('./utils/scheduledMessages');

// Command catalog for the Staff and per-guild Commands pages, from the
// one catalog in handlers/consolidate.js (2.2.38 — this used to scan
// filenames itself). `name` stays the toggle key (the file base name,
// e.g. 'bookmark-message' for the Bookmark message context menu) so
// saved command_toggles rows keep applying; `displayName` is the real
// invocation path shown in the UI ('mod ban', 'Bookmark message').
const { commandCatalog } = require('./handlers/consolidate');
const COMMAND_CATALOG = commandCatalog()
  .map((entry) => ({ name: entry.toggleKey, category: entry.folder, displayName: entry.displayName, type: entry.type }))
  .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));

const app = express();
const PORT = (config.dashboard && config.dashboard.port) || 3010;
const REDIRECT_URI = (config.dashboard && config.dashboard.redirectUri) || `http://localhost:${PORT}/callback`;

// Express 5 changed the default query parser from "extended" (qs) to
// "simple" (Node's querystring). The dashboard only reads flat keys
// (?saved=1, ?token=..., ?q=...), so the two parsers agree here — but pin
// the v4 behavior explicitly so a future nested query param can't silently
// change meaning on the upgrade.
app.set('query parser', 'extended');
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'dashboard', 'views'));
app.use(express.static(path.join(__dirname, '..', 'dashboard', 'public')));
app.use(express.urlencoded({ extended: true }));
// 512kb (was the 100kb default): a settings-backup import file with
// long welcome/goodbye/DM templates can pass 100kb; still far below
// anything that could pressure memory on this dashboard.
app.use(express.json({ limit: '512kb' }));
// CSP nonce (L-03): one random nonce per request, set before helmet so
// the policy can reference it and the inline <script> tags in the views
// can carry it. Inline styles stay 'unsafe-inline' (the views use style
// attributes throughout); inline event handlers are not used.
app.use((req, res, next) => { res.locals.cspNonce = crypto.randomBytes(16).toString('hex'); res.locals.version = require('../package.json').version; next(); });
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", (req, res) => `'nonce-${res.locals.cspNonce}'`],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'https:', 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'self'"],
    },
  },
}));
// Rate limiting (M-17/L-03): keyed on the TCP peer address, never req.ip —
// under trust proxy: 1 req.ip comes from the client-controlled
// X-Forwarded-For header, so an attacker could rotate the apparent IP
// per request and defeat the limit. express-rate-limit v8 requires an
// explicit opt-out to use a keyGenerator that does not fall back to req.ip.
const socketKeyGenerator = (req) => clientSocketAddress(req) || 'unknown';
const rateLimitValidate = { keyGeneratorIpFallback: false };
// 2.2.5: the socket address behind Cloudflare is a shared edge IP, so
// every visitor through that edge shared one 300-request bucket and
// normal use (plus the error-log watch) tripped it. Raise the ceiling
// and don't count static assets. Key stays the socket address —
// CF-Connecting-IP is spoofable by anyone hitting the origin directly,
// so it is not trusted here. Login/setup limiters below stay tight.
app.use(rateLimit({
  windowMs: 15 * 60_000,
  limit: 1500,
  keyGenerator: socketKeyGenerator,
  validate: rateLimitValidate,
  skip: (req) => /\.(css|js|png|jpe?g|gif|svg|webp|ico|woff2?)$/i.test(req.path),
}));
// Tight per-route limiters (L-03): 10 login attempts / 15 min. The local
// login limiter is keyed per username as well, so one attacker's failures
// cannot lock out a different user behind the same proxy address — and
// the local-account lockout (5 failures -> 15 min, localAccounts.js)
// still applies on top.
const loginLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: 10,
  keyGenerator: (req) => `${socketKeyGenerator(req)}|${String(req.body?.username || '').toLowerCase()}`,
  validate: rateLimitValidate,
  message: 'Too many login attempts — try again in 15 minutes.',
});
const setupLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: 20, keyGenerator: socketKeyGenerator, validate: rateLimitValidate,
  message: 'Too many setup attempts — try again in 15 minutes.',
});
// Feature suggestions (2.2.31): 5 submissions / hour per logged-in user
// (keyed on the account, not the socket — everyone behind one Cloudflare
// edge shares a socket address). Votes are not limited here; the global
// limiter above covers them.
const supportLimiter = rateLimit({
  windowMs: 60 * 60_000, limit: 5,
  keyGenerator: socketKeyGenerator, validate: rateLimitValidate,
  message: 'Too many reports — try again in an hour.',
});
const voteLimiter = rateLimit({
  windowMs: 60_000, limit: 30,
  keyGenerator: (req) => `vote|${actorId(req)}`,
  validate: rateLimitValidate,
  message: 'Too many votes — slow down.',
});
const suggestLimiter = rateLimit({
  windowMs: 60 * 60_000, limit: 5,
  keyGenerator: (req) => `suggest|${actorId(req)}`,
  validate: rateLimitValidate,
  message: 'Too many feature suggestions — try again in an hour.',
});
// 2.0.0 (M-03): the session secret fallback 'dev-only-change-me' is a
// publicly-known string (it is in this repo). Warn loudly whenever the
// EFFECTIVE secret is the fallback — the old check only fired for values
// containing 'CHANGE_ME', which the fallback does not. And refuse to start
// on a public interface with the fallback: app.listen(PORT) below binds
// 0.0.0.0, so the dashboard is always public-facing unless the operator
// binds it otherwise. First-run setup is exempt: the wizard generates a
// random secret when it finishes (see the /setup/finish handler), so the
// dashboard must be allowed to start before setup completes.
const FALLBACK_SESSION_SECRET = 'dev-only-change-me';
const configuredSessionSecret = config.dashboard?.sessionSecret || '';
const effectiveSessionSecret = configuredSessionSecret || FALLBACK_SESSION_SECRET;
const usingFallbackSessionSecret = effectiveSessionSecret === FALLBACK_SESSION_SECRET;
app.use(session({
  secret: effectiveSessionSecret,
  resave: false,
  saveUninitialized: false,
  // 30-day login cookie, refreshed on activity (rolling). Sessions live in
  // MySQL via createSessionStore() so they survive dashboard restarts;
  // falls back to MemoryStore with a warning when MySQL is unavailable.
  rolling: true,
  store: createSessionStore(),
  // M-16: SameSite is explicit, not left to the browser default — Lax
  // blocks classic cross-site form POSTs while still allowing the
  // Discord OAuth redirect back to /callback.
  cookie: { httpOnly: true, secure: 'auto', sameSite: 'lax', maxAge: SESSION_MAX_AGE_MS },
}));
// CSRF protection (M-16): every state-changing request must carry the
// session token (see src/utils/dashboardSecurity.js). Mounted after the
// session middleware so req.session is populated.
app.use(requireCsrf);
if (usingFallbackSessionSecret) {
  console.warn('[dashboard] WARNING: dashboard.sessionSecret is not set in config.json — running with the public fallback session secret "dev-only-change-me". Set a long random sessionSecret before exposing this dashboard.');
  // setupComplete is set by the wizard at finish, together with the
  // generated secret — while it is unset, setup hasn't finished and the
  // dashboard must stay up to serve the wizard. (setupNeeded() itself
  // can't be called here: it reads a const declared further down.)
  if (config.setupComplete) {
    console.error('[dashboard] REFUSING TO START: no dashboard.sessionSecret is configured and setup is already complete. Set a long random sessionSecret in config.json (the setup wizard generates one) and restart.');
    process.exit(1);
  }
} else if (configuredSessionSecret.includes('CHANGE_ME')) {
  console.warn('[dashboard] WARNING: dashboard.sessionSecret in config.json is still the default — set a long random string before exposing this publicly.');
}

// Template safety net (1.15.9): home.ejs shows an "expired connection"
// notice when authExpired is true. Default it to false for EVERY request so
// a render that forgets to pass it can never throw "authExpired is not
// defined" — the same class of bug as the 1.15.2 translate crash (a template
// referencing a variable a route doesn't provide). Explicit render locals
// still override this default.
app.use((req, res, next) => {
  res.locals.authExpired = false;
  // CSRF token for templates (M-16): a getter, not a snapshot — the
  // token may only be created later in this request (requireSetupAccess
  // mints it when the setup token is presented, GET /login mints it),
  // and the render happens after that. Mint it eagerly for any session
  // that is already authenticated, so every authed page carries it.
  if (req.session && (req.session.user || req.session.localAccount || req.session.setupAuthorized)) ensureCsrfToken(req);
  Object.defineProperty(res.locals, 'csrfToken', { get: () => req.session?.csrfToken || '', configurable: true, enumerable: true });
  // Local-account identity for templates (1.16.6): the header shows the
  // local username/role when logged in that way, and the staff nav shows
  // the Accounts link only to the Discord owner or a local admin.
  res.locals.localAccount = getLocalAccount(req);
  res.locals.canManageAccounts = canManageAccounts(req);
  next();
});

// --- Discord API helpers -------------------------------------------------------
const discordApi = axios.create({ baseURL: 'https://discord.com/api/v10', timeout: 10_000 });
const botHeaders = () => ({ Authorization: `Bot ${config.token}` });

// Bot-token REST client in the { get, patch } shape the identity util takes
// (src/utils/dashboardIdentity.js) — same calls, same headers as above.
const botRest = () => ({
  get: (url) => discordApi.get(url, { headers: botHeaders() }),
  patch: (url, data) => discordApi.patch(url, data, { headers: botHeaders() }),
});

// Optional public support-server invite (config dashboard.supportServerUrl).
// Only https://discord.gg / discord.com/invite links are shown publicly.
function supportServerUrl() {
  const url = String(config.dashboard?.supportServerUrl || '').trim();
  return /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]+$/.test(url) ? url : '';
}

function inviteUrl() {
  const perms = (config.dashboard && config.dashboard.invitePermissions) || 10223585979638;
  let url = `https://discord.com/oauth2/authorize?client_id=${config.clientId}&permissions=${perms}&scope=bot%20applications.commands`;
  // Post-invite landing (/added) only when the operator registered
  // <publicUrl>/added as an OAuth redirect in the Developer Portal
  // and opted in — an unregistered redirect_uri breaks the invite.
  const publicUrl = String(config.dashboard?.publicUrl || '').replace(/\/$/, '');
  if (config.dashboard?.inviteRedirect && /^https:\/\//.test(publicUrl)) {
    url += `&redirect_uri=${encodeURIComponent(`${publicUrl}/added`)}&response_type=code`;
  }
  return url;
}

// Bot avatar for the "Add to Server" tiles/buttons (2.1.0): the live avatar
// from Discord (GET /users/@me with the bot token), cached for an hour so
// every home/version render doesn't cost an API call. Falls back to the
// local Oracle Raven logo (dashboard/public/img/oracle-raven-logo.png) when
// Discord can't be reached — never throws, never blocks the page.
let botAvatarCache = { url: null, fetchedAt: 0 };
async function getBotAvatarUrl() {
  const fallback = '/img/oracle-raven-logo.png';
  if (botAvatarCache.url && Date.now() - botAvatarCache.fetchedAt < 3600_000) return botAvatarCache.url;
  try {
    const r = await discordApi.get('/users/@me', { headers: botHeaders() });
    const hash = r?.data?.avatar;
    if (hash) {
      const ext = hash.startsWith('a_') ? 'gif' : 'png';
      botAvatarCache = { url: `https://cdn.discordapp.com/avatars/${config.clientId}/${hash}.${ext}?size=128`, fetchedAt: Date.now() };
      return botAvatarCache.url;
    }
  } catch (err) {
    console.warn('[dashboard] bot avatar lookup failed, using local logo:', err.message);
  }
  botAvatarCache = { url: fallback, fetchedAt: Date.now() };
  return fallback;
}

// Human uptime for the staff overview comes from utils/time.js
// (style: 'dashboard', unit: 's', invalid: '—' — garbage in, '—' out,
// never throws on a weird health payload).

// (staffFlag / requireStaff / requireStaffWrite / requireAdmin /
// requireOwner / actorId / getLocalAccount / canManageAccounts /
// handleLocalLogin all come from src/utils/dashboardAuth.js — see the
// require at the top of this file. Local username/password accounts log
// in alongside Discord OAuth; see that module for the session shape.)


// --- First-run setup wizard --------------------------------------------------
const PLACEHOLDER_VALUES = new Set(['', 'YOUR_DISCORD_BOT_TOKEN_HERE', 'YOUR_CLIENT_ID_HERE', 'YOUR_TOKEN_HERE', 'YOUR_CLIENT_ID']);
function isPlaceholder(v) { return typeof v !== 'string' || PLACEHOLDER_VALUES.has(v.trim()); }
function setupNeeded() {
  return !config.setupComplete || isPlaceholder(config.token) || isPlaceholder(config.clientId);
}

// isLocalRequest lives in src/utils/dashboardSecurity.js (H-15): it
// trusts ONLY the TCP peer address (req.socket.remoteAddress) — never
// req.ip / req.hostname, which are header-derived under trust proxy and
// spoofable by any remote client (Host: localhost /
// X-Forwarded-For: 127.0.0.1). A remote client can therefore no longer
// walk the first-run wizard without the printed one-time token.

function requireSetupAccess(req, res, next) {
  if (!setupNeeded()) {
    // Re-runs after setup: owner session only.
    if (req.session.user?.id === config.ownerId) return next();
    return res.redirect('/login');
  }
  if (req.session.setupAuthorized) { ensureCsrfToken(req); return next(); }
  if (req.query.token && setupToken && req.query.token === setupToken) {
    req.session.setupAuthorized = true;
    setupToken = null;
    try { fs.unlinkSync(SETUP_TOKEN_FILE); } catch {}
    ensureCsrfToken(req);
    return next();
  }
  if (isLocalRequest(req)) { req.session.setupAuthorized = true; ensureCsrfToken(req); return next(); }
  return res.status(404).send('Not found.');
}

// One-time setup token (domain access): on first run the dashboard prints a
// long random token to the console and writes it to setup-token.txt
// (gitignored, never uploaded). The wizard URL is /setup?token=<token>.
// The token is single-use: presenting it starts a setup session and
// invalidates it. After setup completes the wizard is disabled entirely
// (setupComplete in config.json). localhost requests are also allowed
// without a token.
let setupToken = null;
const SETUP_TOKEN_FILE = path.join(__dirname, '..', 'setup-token.txt');
function issueSetupToken() {
  if (!setupNeeded()) return;
  setupToken = crypto.randomBytes(32).toString('hex');
  try { fs.writeFileSync(SETUP_TOKEN_FILE, setupToken + '\n', { mode: 0o600 }); } catch {}
  const base = (config.dashboard?.publicUrl || '').replace(/\/$/, '') || `http://localhost:${PORT}`;
  console.log('\n[setup] ============================================================');
  console.log('[setup] FIRST RUN — complete setup at:');
  console.log(`[setup]   ${base}/setup?token=${setupToken}`);
  console.log('[setup] The same token is in setup-token.txt (one-time use).');
  console.log('[setup] ============================================================\n');
}

const SETUP_STEPS = [
  { n: 1, id: 'welcome', title: 'Welcome', optional: false },
  { n: 2, id: 'discord', title: 'Discord', optional: false },
  { n: 3, id: 'database', title: 'Database (MySQL)', optional: false },
  { n: 4, id: 'dashboard', title: 'Dashboard', optional: false },
  { n: 5, id: 'streaming', title: 'Streaming APIs', optional: true },
  { n: 6, id: 'steam', title: 'Steam API', optional: true },
  { n: 7, id: 'misc', title: 'Backups & misc', optional: false },
  { n: 8, id: 'review', title: 'Review & finish', optional: false },
];

function setupData(req) { return req.session.setupData || {}; }
// 2.2.35: the wizard Dashboard step can set dashboard.publicUrl (the
// guides always said it could). Empty = localhost-only. Returns the
// normalized URL (no trailing slash), '' for empty, null for invalid.
function normalizePublicUrl(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return null;
    return raw;
  } catch { return null; }
}
// Redirect everything to the wizard while first-run setup is incomplete.
app.use((req, res, next) => {
  if (!setupNeeded()) return next();
  if (req.path.startsWith('/setup') || req.path === '/style.css' || req.path === '/favicon.svg' || req.path === '/version' || req.path === '/docs' || req.path === '/donate' || req.path.startsWith('/js/') || req.path === '/app.js') return next();
  return res.redirect('/setup');
});

function requireAuth(req, res, next) {
  if (!req.session.user) {
    // API calls (fetch) follow a redirect to /login as a GET and read the
    // 200 HTML login page as success — a delete "worked" while nothing was
    // deleted. Answer 401 JSON for /api/* so the client reports the failure.
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Not signed in — log in again.' });
    return res.redirect('/login');
  }
  next();
}

// Logged-in either way (2.2.31): Discord OAuth (req.session.user) or a
// local dashboard account. requireAuth above stays Discord-only because
// guild pages need a Discord identity; pages that only need *an*
// identity (feature suggestions) use this instead.
function requireLoggedIn(req, res, next) {
  if (req.session.user || getLocalAccount(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Not signed in — log in again.' });
  return res.redirect('/login');
}

async function refreshAccessToken(req) {
  // Discord access tokens last ~7 days. Discord's authorization-code
  // exchange returns a refresh token with no special scope needed (there is
  // NO `offline` scope in Discord OAuth2 — 1.15.4 added it by mistake and
  // Discord rejected the login outright with "invalid scope"). Use the
  // refresh token to get a fresh access token without making the user log
  // in again. Refresh tokens rotate: store the new one whenever Discord
  // returns one.
  if (!req.session.refreshToken) return false;
  try {
    const res = await axios.post('https://discord.com/api/v10/oauth2/token', new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.dashboard.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: req.session.refreshToken,
    }), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    req.session.accessToken = res.data.access_token;
    if (res.data.refresh_token) req.session.refreshToken = res.data.refresh_token;
    if (res.data.expires_in) req.session.tokenExpiresAt = Date.now() + res.data.expires_in * 1000;
    return true;
  } catch (err) {
    console.warn('[dashboard] Discord token refresh failed:', err.response?.data || err.message);
    return false;
  }
}

async function userGuilds(req) {
  // Cached in session for the login; refreshed on each server-picker visit.
  // Refresh proactively when we know the token expired.
  if (req.session.tokenExpiresAt && Date.now() > req.session.tokenExpiresAt && req.session.refreshToken) {
    await refreshAccessToken(req);
  }
  try {
    const res = await discordApi.get('/users/@me/guilds', {
      headers: { Authorization: `Bearer ${req.session.accessToken}` },
    });
    return res.data;
  } catch (err) {
    if (err.response?.status === 401 && req.session.refreshToken) {
      // Token expired mid-flight — refresh once and retry.
      if (await refreshAccessToken(req)) {
        const res = await discordApi.get('/users/@me/guilds', {
          headers: { Authorization: `Bearer ${req.session.accessToken}` },
        });
        return res.data;
      }
    }
    if (err.response?.status === 401) {
      // Refresh failed (or no refresh token — e.g. a session from before
      // 1.15.4). Keep the login itself: req.session.user stays, so pages
      // gated on being logged in keep working — only the Discord connection
      // is dead, and the caller shows a "log in again" notice.
      delete req.session.accessToken;
      delete req.session.refreshToken;
      delete req.session.tokenExpiresAt;
      const expired = new Error('Discord connection expired — log in again to refresh it.');
      expired.authExpired = true;
      throw expired;
    }
    throw err;
  }
}

function canManage(guild) {
  // Manage Guild permission bit (0x20).
  return (BigInt(guild.permissions) & 0x20n) === 0x20n;
}

async function botInGuild(guildId) {
  try {
    await discordApi.get(`/guilds/${guildId}`, { headers: botHeaders() });
    return true;
  } catch { return false; }
}

async function requireGuildAccess(req, res, next) {
  const guildId = req.params.id;
  try {
    const guilds = await userGuilds(req);
    const guild = guilds.find((g) => g.id === guildId);
    if (!guild || !canManage(guild)) return res.status(403).send('You do not have Manage Guild permission for this server.');
    if (!(await botInGuild(guildId))) return res.status(403).send('The bot is not a member of this server. Use "Add to Server" first.');
    req.guildMeta = guild;
    next();
  } catch (err) {
    if (err.authExpired) return res.redirect('/servers');
    console.error('[dashboard] guild access check failed:', err.message);
    res.status(500).send('Could not verify server access — try logging in again.');
  }
}

async function guildChannelsRoles(guildId) {
  const [channels, roles] = await Promise.all([
    discordApi.get(`/guilds/${guildId}/channels`, { headers: botHeaders() }),
    discordApi.get(`/guilds/${guildId}/roles`, { headers: botHeaders() }),
  ]);
  return { channels: channels.data, roles: roles.data };
}


// --- First-run setup wizard routes -------------------------------------------
app.get('/setup', requireSetupAccess, (req, res) => res.redirect('/setup/1'));

app.get('/setup/finish', requireSetupAccess, (req, res) => {
  res.render('setup', {
    user: req.session.user || null, isStaff: false, inviteUrl: inviteUrl(),
    step: { n: 8, id: 'review', title: 'Review & finish' }, steps: SETUP_STEPS,
    data: setupData(req), error: null, links: config._whereToGetKeys || {}, saved: false, finish: true,
    isHttp: req.protocol === 'http' && !isLocalRequest(req), publicUrl: (config.dashboard?.publicUrl || '').replace(/\/$/, ''),
  });
});

app.post('/setup/finish', setupLimiter, requireSetupAccess, async (req, res) => {
  const d = setupData(req);
  if (isPlaceholder(d.token) || isPlaceholder(d.clientId)) return res.redirect('/setup/2?error=' + encodeURIComponent('Bot token and client ID are required — go back to step 2.'));
  const configPath = path.join(__dirname, '..', 'config.json');
  const current = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const next = { ...current };
  next.token = (d.token || '').trim();
  next.clientId = (d.clientId || '').trim();
  next.ownerId = (d.ownerId || '').trim();
  // Wizard-entered public URL wins over whatever config.json already had;
  // a redirect URI still pointing at the localhost default follows it.
  const wizardPublicUrl = normalizePublicUrl(d.publicUrl);
  if (wizardPublicUrl === null) return res.redirect('/setup/4?error=' + encodeURIComponent('Public URL must be a full http(s):// URL, or left blank for localhost-only.'));
  const publicBase = wizardPublicUrl || (current.dashboard?.publicUrl || '').replace(/\/$/, '');
  const enteredRedirect = (d.redirectUri || '').trim();
  const redirectUri = (enteredRedirect && !(publicBase && enteredRedirect.startsWith('http://localhost:')))
    ? enteredRedirect
    : (publicBase ? `${publicBase}/callback` : `http://localhost:${parseInt(d.port, 10) || 3010}/callback`);
  next.dashboard = { ...(current.dashboard || {}), clientSecret: (d.clientSecret || '').trim(), sessionSecret: d.sessionSecret || crypto.randomBytes(32).toString('hex'), port: parseInt(d.port, 10) || 3010, publicUrl: publicBase, redirectUri };
  next.database = { ...(current.database || {}), host: d.dbHost || 'localhost', port: parseInt(d.dbPort, 10) || 3306, user: d.dbUser || 'discord_bot', password: d.dbPassword || '', database: d.dbName || 'discord_bot' };
  next.streams = { ...(current.streams || {}), twitch: { ...(current.streams?.twitch || {}), clientId: d.twitchClientId || '', clientSecret: d.twitchClientSecret || '' }, youtube: { ...(current.streams?.youtube || {}), apiKey: d.youtubeApiKey || '' } };
  next.steam = { ...(current.steam || {}), apiKey: d.steamApiKey || '' };
  next.backups = { ...(current.backups || {}), time: d.backupTime || '03:00', retentionDays: parseInt(d.retentionDays, 10) || 30 };
  if (d.embedColor) next.embedColor = d.embedColor;
  if (d.maxQueueSize) next.music = { ...(current.music || {}), maxQueueSize: parseInt(d.maxQueueSize, 10) || 25 };
  if (d.shardingMode) next.sharding = { ...(current.sharding || {}), mode: d.shardingMode };
  next.setupComplete = true;
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  Object.assign(config, next); // update the live in-memory config
  req.session.setupData = null;
  res.render('setup', {
    user: req.session.user || null, isStaff: false, inviteUrl: inviteUrl(),
    step: { n: 8, id: 'review', title: 'Review & finish' }, steps: SETUP_STEPS,
    data: {}, error: null, links: config._whereToGetKeys || {}, saved: true, finish: true,
    botUsername: d.botUsername || null, isHttp: false, publicUrl: (config.dashboard?.publicUrl || '').replace(/\/$/, ''),
  });
});

app.get('/setup/:step', requireSetupAccess, (req, res) => {
  const n = parseInt(req.params.step, 10);
  if (Number.isNaN(n) || n < 1 || n > SETUP_STEPS.length) return res.redirect('/setup/1');
  // Step 8 is "Review & finish", but the template only renders the review
  // table + Save button when `finish` is true (GET /setup/finish). Without
  // this redirect, /setup/8 rendered an empty page with no finish button.
  if (n === 8) return res.redirect('/setup/finish');
  const step = SETUP_STEPS[n - 1];
  res.render('setup', {
    user: req.session.user || null, isStaff: false, inviteUrl: inviteUrl(),
    step, steps: SETUP_STEPS, data: setupData(req), error: req.query.error || null,
    links: config._whereToGetKeys || {}, saved: false, finish: false, botUsername: null,
    isHttp: req.protocol === 'http' && !isLocalRequest(req), publicUrl: (config.dashboard?.publicUrl || '').replace(/\/$/, ''),
  });
});

app.post('/setup/:step', setupLimiter, requireSetupAccess, async (req, res) => {
  const n = parseInt(req.params.step, 10);
  const body = req.body || {};
  req.session.setupData = { ...setupData(req), ...body };
  const fail = (msg) => res.redirect(`/setup/${n}?error=${encodeURIComponent(msg)}`);
  if (n === 2) {
    // Discord step: the token MUST test successfully — never save an invalid token.
    const token = (body.token || '').trim();
    if (isPlaceholder(token) || isPlaceholder(body.clientId)) return fail('Bot token and client ID are required.');
    try {
      const r = await axios.get('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bot ${token}` }, timeout: 10_000 });
      if (!r.data?.username) return fail('Discord rejected the token (no username returned).');
      req.session.setupData.botUsername = r.data.username;
    } catch (e) {
      return fail(`Discord test failed: ${e.response?.data?.message || e.message}. Check the token and try again.`);
    }
  }
  if (n === 3) {
    // Database step: test the connection; optionally auto-run both SQL files.
    const mysql = require('mysql2/promise');
    let conn;
    try {
      conn = await mysql.createConnection({
        host: body.dbHost || 'localhost', port: parseInt(body.dbPort, 10) || 3306,
        user: body.dbUser, password: body.dbPassword, database: body.dbName, connectTimeout: 8000,
      });
      await conn.query('SELECT 1');
      if (body.autoRunSchema === 'on' || body.autoRunSchema === true) {
        for (const schemaFile of ['schema.sql', 'premium.sql']) {
          const schema = fs.readFileSync(path.join(__dirname, '..', 'sql', schemaFile), 'utf8');
          // Split on ';', then strip full-line comments from each chunk
          // (a chunk starting with '--' may still contain a CREATE TABLE
          // after the header comment — the old filter dropped those).
          const statements = schema.split(';')
            .map((s) => s.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim())
            .filter(Boolean);
          for (const stmt of statements) { await conn.query(stmt).catch(() => {}); }
        }
      }
    } catch (e) {
      return fail(`MySQL connection failed: ${e.message}`);
    } finally { if (conn) await conn.end().catch(() => {}); }
  }
  if (n === 4 && normalizePublicUrl(body.publicUrl) === null) {
    return fail('Public URL must be a full http(s):// URL (e.g. https://bot.example.com), or left blank for localhost-only.');
  }
  if (n === 8) return res.redirect('/setup/finish');
  return res.redirect(`/setup/${Math.min(n + 1, SETUP_STEPS.length)}`);
});

// Test-connection endpoints used by the wizard (local-only, never log secrets).
app.post('/setup/api/test-discord', setupLimiter, requireSetupAccess, async (req, res) => {
  const token = (req.body?.token || '').trim();
  if (!token) return res.status(400).json({ ok: false, error: 'No token provided.' });
  try {
    const r = await axios.get('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bot ${token}` }, timeout: 10_000 });
    res.json({ ok: true, username: r.data.username, id: r.data.id });
  } catch (e) {
    res.json({ ok: false, error: e.response?.data?.message || e.message });
  }
});

app.post('/setup/api/test-db', setupLimiter, requireSetupAccess, async (req, res) => {
  const { host, port, user, password, database } = req.body || {};
  const mysql = require('mysql2/promise');
  let conn;
  try {
    conn = await mysql.createConnection({ host: host || 'localhost', port: parseInt(port, 10) || 3306, user, password, database, connectTimeout: 8000 });
    await conn.query('SELECT 1');
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  } finally { if (conn) await conn.end().catch(() => {}); }
});

// --- Auth routes ---------------------------------------------------------------
// Public version/changelog page: header version from package.json, entries
// parsed from CHANGELOG.md (see src/utils/changelog.js). Never shows a
// version that isn't in CHANGELOG.md — entries come only from that file.
app.get('/version', async (req, res) => {
  const { loadChangelog } = require('./utils/changelog');
  const { version } = require('../package.json');
  // Process start time (1.15.38): the version above comes from package.json
  // on disk, so it cannot prove the running process is fresh — the start
  // time can. If it predates the last restart, the process is stale.
  // Staff-only since 2.1.0: regular users just see what's new.
  const startedAt = new Date(Date.now() - process.uptime() * 1000).toISOString();
  res.render('version', { user: req.session.user || null, guilds: [], inviteUrl: inviteUrl(), isStaff: await staffFlag(req), version, entries: loadChangelog(), startedAt, botAvatarUrl: await getBotAvatarUrl() });
});

// Public privacy policy + terms pages (2.1.3). Static pages, same style as
// the wiki/version pages; linked from the footer on every page.
app.get('/privacy', (req, res) => {
  res.render('privacy', { user: req.session.user || null, guilds: [], inviteUrl: inviteUrl(), isStaff: false });
});

app.get('/terms', (req, res) => {
  res.render('terms', { user: req.session.user || null, guilds: [], inviteUrl: inviteUrl(), isStaff: false });
});

// Public wiki/docs page: static content from docs/content.json + the command
// reference generated live from src/commands (see src/utils/docs.js).
app.get('/docs', async (req, res) => {
  const { getContent, groupedCommands } = require('./utils/docs');
  res.render('docs', { user: req.session.user || null, inviteUrl: inviteUrl(), isStaff: false, content: getContent(), groups: groupedCommands(), botAvatarUrl: await getBotAvatarUrl() });
});

// --- Donations (/donate, 3.1.1) ------------------------------------------------
// Public page, centered like /suggest + /support. The button links
// config.donateUrl when set, else the BNS donate page (3.1.2) via
// donateState() — always a working link.
app.get('/donate', async (req, res) => {
  const { donateState, DONATE_BLURB } = require('./utils/donate');
  res.render('donate', {
    user: req.session.user || null,
    inviteUrl: inviteUrl(),
    isStaff: await staffFlag(req),
    donate: donateState(config.donateUrl),
    blurb: DONATE_BLURB,
  });
});

// --- Public bug reports (/support, 2.1.0) -------------------------------------
// Any dashboard user can report a bug — logged in (Discord identity is
// prefilled from the session) or logged out (optional name/contact fields).
// Reports save to support_reports; the webhook + staff DMs are best-effort
// (src/utils/supportNotify.js) and never fail the submission.
app.get('/support', (req, res) => {
  ensureCsrfToken(req); // anonymous visitors need a token too — the form POSTs
  res.render('support', { user: req.session.user || null, guilds: [], inviteUrl: inviteUrl(), isStaff: false, submitted: req.query.submitted === '1' });
});

app.post('/support', supportLimiter, async (req, res) => {
  const renderForm = (status, error) => res.status(status).render('support', { user: req.session.user || null, guilds: [], inviteUrl: inviteUrl(), isStaff: false, submitted: false, error });
  const title = String(req.body?.title || '').trim().slice(0, 200);
  const body = String(req.body?.body || '').trim().slice(0, 4000);
  const steps = String(req.body?.steps || '').trim().slice(0, 4000);
  const page = String(req.body?.page || '').trim().slice(0, 255);
  const name = String(req.body?.name || '').trim().slice(0, 128);
  const contact = String(req.body?.contact || '').trim().slice(0, 128);
  if (!title || !body) {
    return renderForm(400, 'Tell us briefly what went wrong, and a few more details — both fields are required.');
  }
  if (!db.isEnabled()) {
    return renderForm(503, 'The database is unavailable right now — please try again in a few minutes.');
  }
  const reporterId = req.session.user?.id || null;
  const reporterName = req.session.user?.username || name || null;
  const result = await db.query(
    'INSERT INTO support_reports (reporter_id, reporter_name, reporter_contact, page, title, body, steps) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [reporterId, reporterName, contact || null, page || null, title, body, steps || null],
  );
  if (!result) return renderForm(503, 'Could not save the report — please try again in a few minutes.');
  const report = { id: result.insertId || null, reporter_id: reporterId, reporter_name: reporterName, reporter_contact: contact || null, page: page || null, title, body, steps: steps || null };
  // Fire-and-forget: webhook + staff DMs run in the background so the user
  // gets an instant confirmation; notifySupportReport never throws.
  require('./utils/supportNotify').notifySupportReport(report).catch(() => {});
  res.redirect('/support?submitted=1');
});

// --- Suggest a feature (/suggest, 2.2.31) -------------------------------------
// Ideas for Oracle Raven itself (the per-server /suggest command is for
// ideas for one server). Logged-in only — Discord OAuth or a local
// account. 3.1.0 fan-out: there is no server pick anymore — a submission
// automatically posts its voting embed to EVERY server where the bot is
// present and a suggestions channel is configured, and votes/status
// changes sync all copies (feature_suggestion_posts). Everyone logged
// in can vote here and/or with the Discord buttons (one vote per user,
// toggle/change). Staff triage on /staff/suggestions.
async function suggestPageData(req) {
  const status = featureSuggestions.SUGGESTION_STATUSES.includes(req.query.status) ? req.query.status : '';
  const sort = req.query.sort === 'newest' ? 'newest' : 'votes';
  let suggestions = [];
  if (db.isEnabled()) {
    const order = sort === 'newest'
      ? 's.created_at DESC, s.id DESC'
      : '(s.votes_up - s.votes_down) DESC, s.votes_up DESC, s.created_at DESC, s.id DESC';
    suggestions = await db.query(
      `SELECT s.*, v.vote AS my_vote
         FROM feature_suggestions s
         LEFT JOIN feature_suggestion_votes v
           ON v.suggestion_id = s.id AND v.user_id = ?
        ${status ? 'WHERE s.status = ?' : ''}
        ORDER BY ${order}
        LIMIT 100`,
      status ? [actorId(req), status] : [actorId(req)],
    ) || [];
  }
  const postedCount = parseInt(req.query.posted, 10);
  return {
    user: req.session.user || null,
    inviteUrl: inviteUrl(),
    isStaff: await staffFlag(req),
    suggestions,
    status,
    sort,
    categories: featureSuggestions.SUGGESTION_CATEGORIES,
    statuses: featureSuggestions.SUGGESTION_STATUSES,
    statusLabel: featureSuggestions.STATUS_LABEL,
    categoryLabel: featureSuggestions.categoryLabel,
    votable: featureSuggestions.VOTABLE_STATUSES,
    submitted: req.query.submitted === '1',
    posted: Number.isInteger(postedCount) && postedCount > 0 ? postedCount : 0,
  };
}

// Fan-out targets for the dashboard: configured servers intersected with
// the bot's live guild list when Discord answers that lookup (so servers
// the bot left are not even attempted). If the lookup fails, fall back
// to the configured list — a departed server's post just fails
// gracefully, exactly like a missing-permissions one.
async function featureFanOutTargets() {
  const targets = await featureSuggestions.getConfiguredSuggestionTargets();
  try {
    const r = await discordApi.get('/users/@me/guilds', { headers: botHeaders() });
    const present = new Set((r.data || []).map((g) => String(g.id)));
    return targets.filter((t) => present.has(String(t.guildId)));
  } catch {
    return targets;
  }
}

async function restSendFeaturePost(target, suggestion) {
  const sent = await discordApi.post(`/channels/${target.channelId}/messages`, {
    embeds: [featureSuggestions.featureEmbed(suggestion).toJSON()],
    components: featureSuggestions.featureComponents(suggestion).map((row) => row.toJSON()),
  }, { headers: botHeaders() });
  return sent.data.id;
}

async function restEditFeaturePost(post, suggestion) {
  await discordApi.patch(`/channels/${post.channelId}/messages/${post.messageId}`, {
    embeds: [featureSuggestions.featureEmbed(suggestion).toJSON()],
    components: featureSuggestions.featureComponents(suggestion).map((row) => row.toJSON()),
  }, { headers: botHeaders() });
}

// Post a fresh submission everywhere configured. Best effort per server;
// the submission itself is already saved and never fails on this.
async function fanOutFeatureSuggestionRest(suggestion) {
  const targets = await featureFanOutTargets();
  const fan = await featureSuggestions.fanOutFeatureSuggestion(suggestion, {
    targets,
    existingPosts: [],
    send: restSendFeaturePost,
    recordPost: featureSuggestions.recordFeatureSuggestionPost,
  });
  if (fan.failed.length) {
    console.warn(`[dashboard] feature suggestion #${suggestion.id} could not post to ${fan.failed.length} server(s):`,
      fan.failed.map((f) => `${f.guildId} (${f.error})`).join('; '));
  }
  return fan;
}

// Refresh every posted copy via REST (the dashboard has no gateway
// client), backfilling missing copies while the idea is votable.
async function syncFeatureEmbedRest(suggestion) {
  if (!suggestion) return;
  const targets = featureSuggestions.VOTABLE_STATUSES.has(suggestion.status)
    ? await featureFanOutTargets()
    : [];
  await featureSuggestions.syncFeatureSuggestionEverywhere(suggestion, {
    send: restSendFeaturePost,
    edit: restEditFeaturePost,
    targets,
  });
}

app.get('/suggest', requireLoggedIn, async (req, res) => {
  res.render('suggest', await suggestPageData(req));
});

app.post('/suggest', requireLoggedIn, suggestLimiter, async (req, res) => {
  const renderForm = async (status, error) => res.status(status).render('suggest', {
    ...(await suggestPageData(req)),
    submitted: false,
    error,
    form: {
      title: String(req.body?.title || ''),
      description: String(req.body?.description || ''),
      category: String(req.body?.category || 'other'),
    },
  });
  const { isUserBlacklisted } = require('./utils/blacklist');
  if (await isUserBlacklisted(actorId(req)).catch(() => false)) return renderForm(403, 'You are not able to submit suggestions.');
  const checked = featureSuggestions.validateSuggestion(req.body || {});
  if (!checked.ok) return renderForm(400, checked.error);
  if (!db.isEnabled()) {
    return renderForm(503, 'The database is unavailable right now — please try again in a few minutes.');
  }

  const local = getLocalAccount(req);
  const id = await featureSuggestions.createFeatureSuggestion({
    submitterId: actorId(req),
    submitterName: req.session.user?.username || local?.username || 'unknown',
    ...checked.value,
  });
  if (!id) return renderForm(503, 'Could not save your suggestion — please try again in a few minutes.');

  // Fan out to every configured server (local accounts included — there
  // is no server pick to gate on anymore). Per-server failures are
  // logged inside; the submission stands either way.
  const suggestion = await featureSuggestions.getFeatureSuggestion(id);
  const fan = await fanOutFeatureSuggestionRest(suggestion).catch((err) => {
    console.warn('[dashboard] feature suggestion fan-out failed:', err.response?.data?.message || err.message);
    return { posted: [] };
  });
  return res.redirect(`/suggest?submitted=1${fan.posted.length ? `&posted=${fan.posted.length}` : ''}`);
});

app.post('/suggest/:id/vote', requireLoggedIn, voteLimiter, async (req, res) => {
  const back = `/suggest${req.body?.back ? `?${String(req.body.back).replace(/[^a-zA-Z0-9=&_-]/g, '')}` : ''}`;
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const id = parseInt(req.params.id, 10);
  const result = await featureSuggestions.castFeatureVote(id, actorId(req), req.body?.vote);
  if (!result.ok) return res.status(400).send(result.error);
  await syncFeatureEmbedRest(result.suggestion);
  return res.redirect(back);
});

app.get('/', async (req, res) => {
  if (!req.session.user) {
    // Bot status (2.1.3): ask the localhost health endpoint whether the bot
    // is online, so the landing page can show it. fetchBotHealth never
    // throws and aborts after ~1s, so a dead bot just means no badge — the
    // page still renders fast and nothing else on it is affected.
    let botStatus = null;
    const health = await fetchBotHealth(healthPort(config), { timeoutMs: 1000 });
    if (health && health.online) botStatus = { online: true, version: health.version || null };
    return res.render('home', { user: null, guilds: [], inviteUrl: inviteUrl(), isStaff: false, botAvatarUrl: await getBotAvatarUrl(), botStatus, supportServerUrl: supportServerUrl() });
  }
  res.redirect('/servers');
});

// Login page (1.16.6): Discord OAuth as before, plus a username +
// password form for local dashboard accounts.
app.get('/login', (req, res) => {
  // Mint the CSRF token here so the local-login form can carry it —
  // the page is anonymous, so the locals middleware does not mint one.
  ensureCsrfToken(req);
  res.render('login', { error: null, username: '' });
});

app.get('/login/discord', loginLimiter, (req, res) => {
  const secret = config.dashboard?.clientSecret || '';
  if (!secret || secret.includes('YOUR_')) {
    return res.send('Dashboard OAuth is not configured yet — fill in dashboard.clientSecret in config.json (Discord Developer Portal → OAuth2 → Client Secret), then restart the dashboard.');
  }
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'identify guilds',
    // M-15: random state, stored in the session and verified in
    // /callback — without it an attacker could complete their own
    // Discord OAuth flow in the victim's browser (login CSRF).
    state: newOAuthState(req),
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params}`);
});

app.post('/login/local', loginLimiter, handleLocalLogin);

app.get('/callback', loginLimiter, async (req, res) => {
  const { code, state } = req.query;
  if (!code) return res.redirect('/');
  // M-15: the state must match the one stored when /login/discord was
  // visited. A mismatch (or a callback with no prior login visit) is a
  // login-CSRF attempt — refuse it instead of logging the victim in as
  // whoever owns the code.
  if (!verifyOAuthState(req, state)) return res.status(400).send('Login failed — the login request could not be verified (state mismatch). Please try logging in again.');
  try {
    const tokenRes = await axios.post('https://discord.com/api/v10/oauth2/token', new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.dashboard.clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
    }), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    const accessToken = tokenRes.data.access_token;
    const refreshToken = tokenRes.data.refresh_token;
    const tokenExpiresAt = tokenRes.data.expires_in ? Date.now() + tokenRes.data.expires_in * 1000 : undefined;
    const userRes = await discordApi.get('/users/@me', { headers: { Authorization: `Bearer ${accessToken}` } });
    const discordUser = userRes.data;
    // M-15: regenerate the session before storing the login (fixation
    // defence — the local-login path already does this). The old session
    // id, fixed before login, must not stay valid after it.
    const finish = () => {
      req.session.accessToken = accessToken;
      // Discord returns a refresh token on the authorization-code exchange
      // with no special scope needed, so the access token (~7 days) can be
      // renewed without another login. Stored in the session alongside the
      // user — see refreshAccessToken().
      if (refreshToken) req.session.refreshToken = refreshToken;
      if (tokenExpiresAt) req.session.tokenExpiresAt = tokenExpiresAt;
      req.session.user = discordUser;
      req.session.authType = 'discord';
      delete req.session.localAccount;
      res.redirect('/servers');
    };
    if (typeof req.session.regenerate === 'function') {
      req.session.regenerate((err) => {
        if (err) {
          console.error('[dashboard] OAuth session regenerate failed:', err.message);
          return res.send('Login failed — please try again.');
        }
        finish();
      });
    } else {
      finish();
    }
  } catch (err) {
    console.error('[dashboard] OAuth callback failed:', err.response?.data || err.message);
    res.send('Login failed — check the dashboard clientSecret / redirectUri in config.json, then try again.');
  }
});

// L-12: logout is a state-changing action, so it is POST-only (with the
// CSRF token, like every other mutation). A GET /logout used to destroy
// the session — any page or image pointing at it logged the user out.
// The header link is now a small POST form (partials/header.ejs).
app.post('/logout', (req, res) => { req.session.destroy(() => res.redirect('/')); });

// Invite flow: prominent button links here (opens in a new tab); after Discord,
// the user lands on /added.
app.get('/invite', (req, res) => res.redirect(inviteUrl()));
app.get('/added', async (req, res) => res.render('added', { user: req.session.user || null, inviteUrl: inviteUrl(), isStaff: await staffFlag(req) }));

// --- Server picker -------------------------------------------------------------
app.get('/servers', requireAuth, async (req, res) => {
  try {
    const guilds = (await userGuilds(req)).filter(canManage);
    const withBot = [];
    for (const g of guilds) {
      withBot.push({ ...g, botPresent: await botInGuild(g.id) });
    }
    res.render('home', { user: req.session.user, guilds: withBot.filter((g) => g.botPresent), inviteUrl: inviteUrl(), isStaff: await staffFlag(req), botAvatarUrl: await getBotAvatarUrl() });
  } catch (err) {
    console.error('[dashboard] /servers failed:', err.message);
    if (err.authExpired) {
      // Discord connection is dead but the login isn't: show the picker with
      // a "log in again" notice instead of forcing a fresh login.
      return res.render('home', { user: req.session.user, guilds: [], inviteUrl: inviteUrl(), isStaff: await staffFlag(req), authExpired: true, botAvatarUrl: await getBotAvatarUrl() });
    }
    res.redirect('/login');
  }
});

// --- Per-guild auto setup wizard (3.1.1) -------------------------------------
// Guided per-server setup: one feature per step, every step skippable,
// progress persisted per guild (guild_setup_wizard) so an admin can
// leave and resume. Same gating as every per-server page
// (requireAuth + requireGuildAccess = Manage Guild in this server).
// Saves write through the exact same paths as the settings tabs —
// guildSettings / premiumSettings / automod / logChannels patches built
// by utils/setupWizard.js, reactionRoles.addMapping, tempvc hub
// creation, featureToggles.setToggle — never parallel config storage.
// Skip/Back apply no settings patch at all. Registered before the
// /guilds/:id/:module route so 'setup-wizard' is not read as a module.
const setupWizard = require('./utils/setupWizard');

// Current values for a step's fields, merged from the same stores the
// settings tabs read, plus the existing-count note for the two steps
// whose save creates something (reaction-role mapping / temp VC hub).
async function wizardStepContext(guildId, step) {
  const settings = await getGuildSettings(guildId);
  const { getPremiumSettings } = require('./utils/premiumSettings');
  const premium = await getPremiumSettings(guildId);
  const automod = await require('./utils/automod').getSettings(guildId);
  const logChannels = await require('./utils/logChannels').getLogChannels(guildId);
  const values = {
    ...settings,
    ...premium,
    // Automod keys (enabled, blockInvites, ...) and the log master
    // channel use their own names in the step definitions.
    enabled: automod.enabled,
    blockInvites: automod.blockInvites,
    blockLinks: automod.blockLinks,
    spamAction: automod.spamAction,
    spamMaxMessages: automod.spamMaxMessages,
    spamWindowSeconds: automod.spamWindowSeconds,
    masterChannelId: logChannels.master || '',
  };
  // The automod step's log channel shows automod's OWN setting (blank =
  // fall back to the master log channel), not the effective channel —
  // pre-filling the effective/master channel and saving would pin
  // automod logs to it, so a later master change would stop moving them.
  if (step?.id === 'automod') {
    values.logChannelId = automod.logChannelId || '';
    // Public-hosting safe start: brand-new guilds (no settings row yet)
    // get the automod step prefilled ON + block invites, matching the
    // step blurb — clicking Save & next actually enables it. Existing
    // guilds see their real current values.
    if (!settings._fromDb) { values.enabled = true; values.blockInvites = true; }
  }
  let existingNote = null;
  let existingCount = 0;
  if (step?.id === 'reactionroles' && db.isEnabled()) {
    const rows = await db.query('SELECT COUNT(*) AS n FROM reaction_roles WHERE guild_id = ?', [guildId]) || [];
    existingCount = rows[0]?.n || 0;
    existingNote = existingCount
      ? `This server already has ${existingCount} reaction-role mapping(s). Add another below, or clear the fields and Save to move on without changing them.`
      : 'No reaction-role mappings yet in this server.';
    values.channelId = '';
    values.messageId = '';
    values.emojiUnicode = '';
    values.roleId = '';
  }
  if (step?.id === 'tempvc') {
    const { listHubs } = require('./utils/tempvc');
    const hubs = await listHubs(guildId).catch(() => []);
    existingCount = hubs.length || (settings.tempvcCreateChannelId ? 1 : 0);
    existingNote = existingCount
      ? `This server already has ${existingCount} temp VC hub(s). Create another below, or leave the category blank and Save to move on without changing them.`
      : 'No temp VC hubs yet in this server.';
    values.categoryId = '';
    values.name = '➕ Join to Create';
  }
  return { values, existingNote, existingCount };
}

async function wizardFeatureStates(guildId) {
  const rows = db.isEnabled()
    ? (await db.query("SELECT feature, guild_id, enabled FROM feature_toggles WHERE guild_id IN ('', ?)", [guildId]) || [])
    : [];
  return setupWizard.featureStatesFromRows(rows);
}

async function renderWizard(req, res, { stepId, state, error = null, submittedValues = null }) {
  const guildId = req.params.id;
  const step = stepId === setupWizard.SUMMARY ? null : setupWizard.stepById(stepId);
  const { channels, roles } = await guildChannelsRoles(guildId).catch(() => ({ channels: [], roles: [] }));
  const ctx = step ? await wizardStepContext(guildId, step) : { values: {}, existingNote: null };
  res.render('setup-wizard', {
    user: req.session.user,
    guild: req.guildMeta,
    inviteUrl: inviteUrl(),
    isStaff: await staffFlag(req),
    steps: setupWizard.STEPS,
    step,
    stepNumber: step ? setupWizard.STEP_IDS.indexOf(step.id) + 1 : null,
    state,
    wizardProgress: setupWizard.progress(state),
    summary: setupWizard.summaryRows(state),
    values: submittedValues || ctx.values,
    existingNote: ctx.existingNote,
    channels,
    roles,
    featureList: FEATURES,
    featureStates: step?.special === 'features' ? await wizardFeatureStates(guildId) : {},
    error,
  });
}

app.get('/guilds/:id/setup-wizard', requireAuth, requireGuildAccess, async (req, res) => {
  const state = await setupWizard.getWizardState(req.params.id);
  // Resume where this guild left off (summary once every step settled).
  res.redirect(`/guilds/${req.params.id}/setup-wizard/${state.currentStep}`);
});

app.get('/guilds/:id/setup-wizard/:step', requireAuth, requireGuildAccess, async (req, res) => {
  const { id, step: stepId } = req.params;
  if (stepId !== setupWizard.SUMMARY && !setupWizard.stepById(stepId)) {
    return res.status(404).send('Unknown setup wizard step.');
  }
  let state = await setupWizard.getWizardState(id);
  // Viewing a step is where the admin now is — persist it so leaving
  // and coming back resumes on this exact step.
  if (state.currentStep !== stepId) {
    state = setupWizard.applyAction(state, stepId, 'goto').state;
    await setupWizard.saveWizardState(id, state, req.session.user.id);
  }
  await renderWizard(req, res, { stepId, state });
});

app.post('/guilds/:id/setup-wizard/:step', requireAuth, requireGuildAccess, async (req, res) => {
  const { id, step: stepId } = req.params;
  const action = String(req.body?.action || '');
  const isSummary = stepId === setupWizard.SUMMARY;
  const step = isSummary ? null : setupWizard.stepById(stepId);
  if (!isSummary && !step) return res.status(404).send('Unknown setup wizard step.');
  const state = await setupWizard.getWizardState(id);
  const actor = req.session.user.id;
  const goNext = async (result) => {
    await setupWizard.saveWizardState(id, result.state, actor);
    res.redirect(`/guilds/${id}/setup-wizard/${result.next}`);
  };

  // Summary actions: finish (audited), re-run, back to the last step.
  if (isSummary) {
    const result = setupWizard.applyAction(state, stepId, action, actor);
    if (result.error) return renderWizard(req, res, { stepId, state, error: result.error });
    if (action === 'finish') {
      await staffUtils.audit(
        actor,
        'setup-wizard.complete',
        id,
        `done=${result.state.done.join(',') || 'none'} skipped=${result.state.skipped.join(',') || 'none'}`,
      ).catch(() => {});
    }
    if (action === 'restart') {
      await staffUtils.audit(actor, 'setup-wizard.restart', id, `setupComplete=${result.state.setupComplete}`).catch(() => {});
    }
    return goNext(result);
  }

  // Skip / Back: settle or move WITHOUT applying any settings patch —
  // skipping a step changes nothing but wizard progress.
  if (action === 'skip' || action === 'back') {
    if (action === 'back' && setupWizard.STEP_IDS.indexOf(stepId) === 0) {
      return res.redirect(`/guilds/${id}/general`);
    }
    return goNext(setupWizard.applyAction(state, stepId, action, actor));
  }
  if (action !== 'save') {
    return renderWizard(req, res, { stepId, state, error: 'Unknown wizard action.' });
  }

  // Save: validate the whole step first (same id/type checks as the
  // settings endpoints), then write through the existing save paths.
  const { channels, roles } = await guildChannelsRoles(id).catch(() => ({ channels: [], roles: [] }));
  const fail = (error, submittedValues) => renderWizard(req, res, { stepId, state, error, submittedValues });
  const submitted = { ...req.body };
  delete submitted._csrf;
  delete submitted.action;
  // Unchecked toggles are absent from a form post — record them as
  // false so an error re-render doesn't resurrect the old checked state.
  for (const field of step.fields) {
    if (field.type === 'toggle') submitted[field.key] = submitted[field.key] === 'true';
  }

  if (step.special === 'features') {
    const current = await wizardFeatureStates(id);
    const changes = setupWizard.buildFeatureChanges(req.body, current);
    if (changes.length && !db.isEnabled()) {
      return fail('MySQL is not connected, so feature toggles cannot be saved right now.', submitted);
    }
    for (const change of changes) {
      await setToggle('feature_toggles', change.feature, id, change.enabled, actor);
    }
    return goNext(setupWizard.applyAction(state, stepId, 'save', actor));
  }

  const built = setupWizard.buildStepPatch(stepId, req.body, { channels, roles, guildId: id });
  if (!built.ok) {
    const ctx = await wizardStepContext(id, step);
    return fail(built.errors.join(' '), { ...ctx.values, ...submitted });
  }

  if (step.special === 'reactionroles') {
    const { channelId, messageId, emojiUnicode, roleId } = built.special;
    if (!channelId) {
      // Blank form: only a valid "already set up, move on" when
      // mappings already exist — otherwise it would mark an empty
      // step as set.
      const { existingCount } = await wizardStepContext(id, step);
      if (!existingCount) return fail('Add a reaction-role mapping below, or Skip this step.', submitted);
      return goNext(setupWizard.applyAction(state, stepId, 'save', actor));
    }
    if (!db.isEnabled()) return fail('Database unavailable — reaction roles cannot be saved right now.', submitted);
    const { resolveEmojiInput, addMapping } = require('./utils/reactionRoles');
    let emoji;
    try {
      emoji = resolveEmojiInput('', emojiUnicode);
    } catch (e) {
      return fail(e.message, submitted);
    }
    try {
      await addMapping(
        { guildId: id, channelId, messageId, emoji, roleId, exclusive: false, botUserId: config.clientId },
        reactionRolesDiscord(),
      );
    } catch (e) {
      return fail(e.message, submitted);
    }
    await staffUtils.audit(actor, 'reaction-role.add', messageId, `guild=${id} channel=${channelId} emoji=${emoji} role=${roleId} via=setup-wizard`).catch(() => {});
    return goNext(setupWizard.applyAction(state, stepId, 'save', actor));
  }

  if (step.special === 'tempvc') {
    const categoryId = built.special.categoryId;
    const name = (built.special.name || '➕ Join to Create').slice(0, 100);
    if (!categoryId) {
      const { existingCount } = await wizardStepContext(id, step);
      if (!existingCount) return fail('Pick a category to create the hub in, or Skip this step.', submitted);
      return goNext(setupWizard.applyAction(state, stepId, 'save', actor));
    }
    if (!db.isEnabled()) return fail('Database unavailable — temp VC hubs cannot be saved right now.', submitted);
    // Same creation path as POST /api/guilds/:id/tempvc-hubs: create
    // the Discord channel, register the hub, delete the channel again
    // if the save fails so no orphan hub is left behind.
    const { listHubs, migrateLegacyHub, registerHub, MAX_HUBS } = require('./utils/tempvc');
    await migrateLegacyHub(id, await getGuildSettings(id));
    const hubs = await listHubs(id);
    if (hubs.length >= MAX_HUBS) return fail(`This server already has the maximum of ${MAX_HUBS} temp VC hubs.`, submitted);
    let created;
    try {
      created = await discordApi.post(`/guilds/${id}/channels`, { name, type: 2, parent_id: categoryId }, { headers: botHeaders() });
    } catch (e) {
      const detail = e.response?.data?.message || e.message;
      return fail(e.response?.status === 403
        ? 'Discord refused: the bot needs the Manage Channels permission in this server.'
        : `Discord refused the channel create: ${detail}`, submitted);
    }
    const channelId = created?.data?.id;
    if (!channelId) return fail('Discord did not return a channel id.', submitted);
    const { error: hubError } = await registerHub(id, channelId, categoryId, 1);
    if (hubError) {
      await discordApi.delete(`/channels/${channelId}`, { headers: botHeaders() }).catch(() => {});
      return fail(`Could not save the hub: ${hubError.sqlMessage || hubError.message}`, submitted);
    }
    await staffUtils.audit(actor, 'tempvc-hub.add', channelId, `guild=${id} category=${categoryId} name=${name} via=setup-wizard`).catch(() => {});
    return goNext(setupWizard.applyAction(state, stepId, 'save', actor));
  }

  // Settings-patch steps, in a fixed order. Each patch is the exact
  // key set its settings tab saves; a failed (DB-down) save stops the
  // step unmarked so the admin can retry instead of believing it saved.
  const dbDown = 'MySQL is not connected, so these settings cannot be saved durably right now — nothing was marked done.';
  if (built.patches.log) {
    const { saved } = await require('./utils/logChannels')
      .setLogChannels(id, { master: built.patches.log.masterChannelId || '' });
    if (!saved) return fail(dbDown, submitted);
  }
  if (built.patches.premium) {
    const { saved } = await require('./utils/premiumSettings').setPremiumSettings(id, built.patches.premium);
    if (!saved) return fail(dbDown, submitted);
  }
  if (built.patches.automod) {
    const { saved } = await require('./utils/automod').setSettings(id, built.patches.automod);
    if (!saved) return fail(dbDown, submitted);
  }
  if (built.patches.guild) {
    const { saved } = await setGuildSettings(id, built.patches.guild);
    if (!saved) return fail(dbDown, submitted);
  }
  return goNext(setupWizard.applyAction(state, stepId, 'save', actor));
});

// --- Per-server settings pages (one per module) --------------------------------
const MODULES = ['general', 'identity', 'moderation', 'logs', 'tickets', 'transcripts', 'serverstats', 'streams', 'music', 'leveling', 'reactionroles', 'gameservers', 'commands', 'applications', 'invites', 'welcome', 'automod', 'suggestions', 'economy', 'starboard', 'customcommands', 'faq', 'scheduled', 'roles', 'verification', 'counting', 'tempvc', 'birthdays', 'analytics', 'settings-backup', 'giveaways', 'ai', 'modmail', 'games', 'emojis', 'media', 'threads', 'confessions', 'events', 'embeds', 'embed-creator', 'polls', 'announcements'];

app.get('/guilds/:id', requireAuth, requireGuildAccess, (req, res) => res.redirect(`/guilds/${req.params.id}/general`));

app.get('/guilds/:id/:module', requireAuth, requireGuildAccess, async (req, res) => {
  const { id, module } = req.params;
  if (!MODULES.includes(module)) return res.status(404).send('Unknown settings module.');
  const settings = await getGuildSettings(id);
  const { channels, roles } = await guildChannelsRoles(id).catch(() => ({ channels: [], roles: [] }));
  let streamers = [];
  let tickets = [];
  let gameServers = [];
  let applicationForms = [];
  let pendingApplications = [];
  let inviteLeaderboard = [];
  let inviteStats = [];
  let automodSettings = null;
  let automodActions = [];
  let suggestions = [];
  let premiumSettings = null;
  let shopItems = [];
  let customCommands = [];
  let faqs = [];
  let scheduledMessages = [];
  let countingSettings = null;
  let birthdays = [];
  let reactionRoleMappings = [];
  let tempvcHubs = [];
  // 1.16.20: log channels (master + per-type) + the effective channel each
  // type resolves to. Loaded for every module so the old pickers (general,
  // moderation, automod) can show the effective channel.
  let logChannels;
  let logChannelsEffective;
  let logChannelTypes;
  let analyticsData = null;
  let giveaways = [];
  let aiUsage = null;
  let aiConfigured = false;
  let mcWidgets = [];
  let voiceStats = [];
  let voiceRate = null;
  let colorRoles = [];
  let modmailThreads = [];
  let modmailBlocks = [];
  let workJobs = [];
  let recentRobs = [];
  let tempRoles = [];
  let threadOverrides = [];
  let xpShopItems = [];
  let pendingConfessions = [];
  let ticketPanels = [];
  // 2.2.4: per-server closed-ticket transcripts tab.
  let transcripts = [];
  let transcriptQuery = '';
  let transcriptsCapped = false;
  let inviteRoleRules = [];
  let prestigeLeaderboard = [];
  let countdowns = [];
  let emojis = [];
  let tempBans = [];
  let lotteryStatus = null;
  let lotteryDraws = [];
  let serverRules = null;
  let playlists = [];
  let triviaSettings = null;
  let triviaLeaderboard = [];
  let roleMenus = [];
  let milestoneSettings = null;
  let milestoneNext = null;
  let translateSettings = null;
  let identity = null;
  // 1.7.x / 1.8.x tabs.
  let scheduledEventsList = [];
  let wordleLeaderboard = [];
  let wordleToday = null;
  let slowmodeSchedules = [];
  let statusRoleRules = [];
  let builtEmbeds = [];
  let pastPolls = [];
  let ticketRatingStats = null;
  let inviteRewardList = [];
  let inactiveMembers = null;
  // Setup wizard entry card (3.1.1) — General tab only, so other tabs
  // never pay for the state read.
  let wizardState = null;
  if (module === 'general') {
    wizardState = await setupWizard.getWizardState(id).catch(() => null);
  }
  if (db.isEnabled()) {
    streamers = await db.query('SELECT * FROM streamers WHERE guild_id = ?', [id]) || [];
    tickets = await db.query('SELECT * FROM tickets WHERE guild_id = ? ORDER BY id DESC LIMIT 20', [id]) || [];
    gameServers = await db.query('SELECT * FROM game_servers WHERE guild_id = ?', [id]) || [];
    applicationForms = await db.query(`SELECT f.*, (SELECT COUNT(*) FROM applications a WHERE a.form_id = f.id AND a.status = 'pending') AS pending_count, (SELECT COUNT(*) FROM applications a WHERE a.form_id = f.id) AS total_count FROM application_forms f WHERE f.guild_id = ? ORDER BY f.id`, [id]) || [];
    pendingApplications = await db.query(`SELECT a.*, f.name AS form_name FROM applications a JOIN application_forms f ON f.id = a.form_id WHERE a.guild_id = ? AND a.status = 'pending' ORDER BY a.id DESC LIMIT 50`, [id]) || [];
    // 2.0.0 (H-01): mysql2 returns JSON columns already parsed — the
    // settings template JSON.parsed these and the catch wiped them, so
    // forms showed no questions and the review queue no answers.
    // Normalize here so the template always sees arrays.
    for (const f of applicationForms) f.questions = parseJsonArray(f.questions);
    for (const a of pendingApplications) a.answers = parseJsonArray(a.answers);
    inviteLeaderboard = await db.query('SELECT user_id, total_invites, valid_invites, leaves, fake_invites FROM user_invites WHERE guild_id = ? ORDER BY valid_invites DESC, total_invites DESC LIMIT 10', [id]) || [];
    inviteStats = await db.query('SELECT user_id, total_invites, valid_invites, leaves, fake_invites, updated_at FROM user_invites WHERE guild_id = ? ORDER BY valid_invites DESC LIMIT 50', [id]) || [];
    const automodRows = await db.query('SELECT * FROM automod_settings WHERE guild_id = ?', [id]) || [];
    automodSettings = automodRows[0] || null;
    // 1.16.19: mysql2 returns JSON columns (banned_words, exempt_roles,
    // exempt_channels) already parsed as JS arrays, but the settings
    // template JSON.parses these fields — JSON.parse([]) throws
    // ("Unexpected end of JSON input") and 500s the Automod page for
    // any guild with a saved row (fresh guilds render fine because the
    // row is null and the template falls back to the string '[]').
    // Normalize them back to JSON strings here so the template always
    // sees the shape it was written for.
    if (automodSettings) {
      for (const key of ['banned_words', 'exempt_roles', 'exempt_channels']) {
        const v = automodSettings[key];
        if (v != null && typeof v !== 'string') automodSettings[key] = JSON.stringify(v);
      }
    }
    automodActions = await db.query('SELECT * FROM automod_actions WHERE guild_id = ? ORDER BY id DESC LIMIT 50', [id]) || [];
    suggestions = await db.query('SELECT * FROM suggestions WHERE guild_id = ? ORDER BY id DESC LIMIT 50', [id]) || [];
    // Premium features (own table, see src/utils/premiumSettings.js).
    const { getPremiumSettings } = require('./utils/premiumSettings');
    premiumSettings = await getPremiumSettings(id);
    shopItems = await db.query('SELECT * FROM shop_items WHERE guild_id = ? ORDER BY price ASC', [id]) || [];
    customCommands = await db.query('SELECT trigger_word, response, use_count FROM custom_commands WHERE guild_id = ? ORDER BY trigger_word', [id]) || [];
    faqs = await db.query('SELECT id, trigger_phrase, response, match_type, use_count FROM faq_responses WHERE guild_id = ? ORDER BY created_at ASC', [id]) || [];
    scheduledMessages = await scheduledMessagesUtil.listScheduled(id, 100);
    // 3.1.0: attach the edit-form fields in the row's own timezone plus
    // a hex color string, so the template never does timezone math.
    for (const s of scheduledMessages) {
      const local = scheduledMessagesUtil.localDateTime(s.send_at, s.timezone);
      s.localDate = local.date;
      s.localTime = local.time;
      s.embedColorHex = s.embed && Number.isInteger(s.embed.color)
        ? `#${s.embed.color.toString(16).padStart(6, '0')}`
        : '#5865f2';
    }
    const countingRows = await db.query('SELECT * FROM counting_settings WHERE guild_id = ?', [id]) || [];
    countingSettings = countingRows[0] || null;
    birthdays = await db.query('SELECT user_id, month, day, year FROM birthdays WHERE guild_id = ? ORDER BY month, day LIMIT 50', [id]) || [];
    reactionRoleMappings = await db.query('SELECT id, message_id, channel_id, emoji, role_id, required_role_id, min_days_in_server, min_level, exclusive FROM reaction_roles WHERE guild_id = ? ORDER BY message_id', [id]) || [];
    // Analytics (1.3.4) + giveaways (1.3.1) — only queried for their tabs.
    if (module === 'analytics') {
      const analytics = require('./utils/analytics');
      const { getActiveBoost } = require('./utils/leveling');
      const days = analytics.clampDays(req.query.days);
      const daily = await analytics.getDailyStats(id, days);
      analyticsData = {
        days,
        daily,
        summary: analytics.summarizeDaily(daily),
        // Inline-SVG geometry computed server-side (no chart library,
        // no client JS needed): member-growth line + grouped
        // messages/commands bars + joins/leaves bars.
        memberChart: analytics.svgLine(daily.map((d) => d.member_count)),
        activityChart: analytics.svgBarGroups([
          daily.map((d) => d.messages_count),
          daily.map((d) => d.commands_count),
        ]),
        joinsChart: analytics.svgBarGroups([
          daily.map((d) => d.joins),
          daily.map((d) => d.leaves),
        ], { height: 120 }),
        topXp: await analytics.getTopUsersByXp(id, 10),
        topChannels: await analytics.getTopChannels(id, days, 10),
        topCommands: await analytics.getTopCommands(id, days, 10),
        topCommandUsers: await analytics.getTopUsersByCommands(id, 10),
        activeBoost: await getActiveBoost(id).catch(() => null),
      };
      // Show names next to IDs in the two user leaderboards (same
      // "Name (id)" labels as the staff list). One resolve call covers
      // both lists; IDs are de-duplicated inside resolveUserLabels, and
      // unresolvable IDs fall back to the raw ID with an "unknown user"
      // note — never crash the page.
      const labels = await resolveUserLabels([
        ...analyticsData.topXp.map((u) => u.user_id),
        ...analyticsData.topCommandUsers.map((u) => u.user_id),
      ]);
      for (const u of [...analyticsData.topXp, ...analyticsData.topCommandUsers]) {
        u.user_label = labels.get(String(u.user_id));
      }
    }
    // Birthdays (1.16.22): show the user's name next to the date in the
    // Upcoming birthdays list. Guild display name first (server nickname,
    // else global name, else username); unresolvable IDs fall back to the
    // raw ID with an "unknown user" note — never crash the page. Only
    // resolved for the Birthdays tab, so other tabs never pay for the
    // lookups (the list is capped at 50, de-duplicated inside the
    // resolver).
    if (module === 'birthdays' && birthdays.length) {
      const labels = await resolveGuildMemberLabels(id, birthdays.map((b) => b.user_id)).catch(() => new Map());
      for (const b of birthdays) b.user_label = labels.get(String(b.user_id)) || String(b.user_id);
    }
    if (module === 'giveaways') {
      giveaways = await db.query("SELECT * FROM giveaways WHERE guild_id = ? ORDER BY ends_at DESC LIMIT 20", [id]) || [];
    }
    if (module === 'ai') {
      const ai = require('./utils/ai');
      aiUsage = await ai.getDailyUsage(id);
      aiConfigured = ai.isAiConfigured();
    }
    if (module === 'gameservers') {
      mcWidgets = await db.query('SELECT w.*, s.name AS server_name FROM mc_widgets w LEFT JOIN game_servers s ON s.id = w.server_id WHERE w.guild_id = ?', [id]) || [];
    }
    if (module === 'leveling') {
      const { getVoiceLeaderboard } = require('./utils/voiceXp');
      voiceStats = await getVoiceLeaderboard(id, 10);
      voiceRate = settings.voiceXpPerMinute ?? null;
    }
    if (module === 'roles') {
      const { getColorRoles } = require('./utils/colorRoles');
      colorRoles = await getColorRoles(id);
    }
    if (module === 'modmail') {
      modmailThreads = await db.query("SELECT * FROM modmail_threads WHERE guild_id = ? ORDER BY created_at DESC LIMIT 50", [id]) || [];
      modmailBlocks = await db.query('SELECT * FROM modmail_blocks WHERE guild_id = ?', [id]) || [];
    }
    if (module === 'economy') {
      // Work jobs (1.12.3) + recent robberies (1.12.6).
      const { listJobs } = require('./utils/workJobs');
      const { recentRobs: getRecentRobs } = require('./utils/robbery');
      workJobs = await listJobs(id).catch(() => []);
      recentRobs = await getRecentRobs(id, 20).catch(() => []);
    }
    // 1.11.x tabs: ticket panels (tickets), invite role rules (invites),
    if (module === 'moderation') {
      const { getActiveTempbans } = require('./utils/tempban');
      tempBans = await getActiveTempbans(id).catch(() => []) || [];
    }
    if (module === 'economy') {
      const lottery = require('./utils/lottery');
      const weekStart = lottery.formatWeekStart(new Date());
      const sold = await db.query('SELECT COUNT(*) AS n FROM lottery_tickets WHERE guild_id = ? AND week_start = ?', [id, weekStart]) || [];
      lotteryDraws = await db.query('SELECT * FROM lottery_draws WHERE guild_id = ? ORDER BY drawn_at DESC LIMIT 10', [id]) || [];
      lotteryStatus = {
        weekStart,
        ticketsSold: sold[0]?.n || 0,
        jackpot: await lottery.jackpotForWeek(id, weekStart).catch(() => 0),
        nextDraw: lottery.nextDrawDate(new Date()).toISOString(),
      };
    }
    if (module === 'general') {
      const { getRules } = require('./utils/serverRules');
      serverRules = await getRules(id).catch(() => null);
    }
    // prestige leaderboard (leveling), countdowns (scheduled), emojis.
    if (module === 'tickets') {
      ticketPanels = await db.query('SELECT * FROM ticket_panels WHERE guild_id = ? ORDER BY id', [id]).catch(() => []) || [];
      // 1.16.21: normalize each panel's ping roles for the template —
      // mysql2 returns JSON columns parsed, older rows may hold a string,
      // and pre-migration rows have no column at all.
      const { normalizePingRoleIds } = require('./utils/tickets');
      ticketPanels = ticketPanels.map((p) => ({ ...p, pingRoleIds: normalizePingRoleIds(p.ping_role_ids) }));
    }
    if (module === 'invites') {
      inviteRoleRules = await db.query('SELECT * FROM invite_role_rules WHERE guild_id = ? ORDER BY invite_code', [id]).catch(() => []) || [];
    }
    if (module === 'leveling') {
      const { getPrestigeLeaderboard } = require('./utils/leveling');
      prestigeLeaderboard = await getPrestigeLeaderboard(id, 10);
    }
    if (module === 'scheduled') {
      countdowns = await db.query('SELECT * FROM countdowns WHERE guild_id = ? ORDER BY ends_at', [id]).catch(() => []) || [];
    }
    if (module === 'emojis' || module === 'reactionroles') {
      const res = await discordApi.get(`/guilds/${id}/emojis`, { headers: botHeaders() }).catch(() => null);
      emojis = res?.data || [];
    }
    // 1.10.x tabs: playlists (music), daily trivia (games), role menus (roles),
    // milestones + translate (general).
    if (module === 'music') {
      playlists = await db.query('SELECT * FROM music_playlists WHERE guild_id = ? ORDER BY updated_at DESC LIMIT 100', [id]) || [];
      // 2.0.0 (H-01): tracks arrives already parsed — normalize so the
      // template counts the array instead of JSON.parse()ing it.
      for (const p of playlists) p.tracks = parseJsonArray(p.tracks);
    }
    if (module === 'games') {
      const dailyTrivia = require('./utils/dailyTrivia');
      triviaSettings = await dailyTrivia.getTriviaSettings(id);
      triviaLeaderboard = await dailyTrivia.getTriviaLeaderboard(id, 10);
    }
    if (module === 'roles') {
      roleMenus = await db.query('SELECT m.*, (SELECT COUNT(*) FROM role_menu_items i WHERE i.menu_id = m.id) AS item_count FROM role_menus m WHERE m.guild_id = ? ORDER BY m.id DESC', [id]) || [];
    }
    // 1.15.9: these four were declared above and referenced by settings.ejs
    // but never fetched or passed to the render — opening the Threads,
    // Confessions, or Roles tab threw "X is not defined".
    if (module === 'threads') {
      threadOverrides = await db.query('SELECT channel_id, archive_minutes FROM thread_archive_settings WHERE guild_id = ?', [id]) || [];
    }
    if (module === 'confessions') {
      pendingConfessions = await db.query("SELECT * FROM confessions WHERE guild_id = ? AND status = 'pending' ORDER BY created_at", [id]) || [];
    }
    if (module === 'roles') {
      const { getActiveTempRoles } = require('./utils/tempRoles');
      tempRoles = await getActiveTempRoles(id).catch(() => []) || [];
      const { getShopItems } = require('./utils/xpShop');
      xpShopItems = await getShopItems(id).catch(() => []) || [];
    }
    if (module === 'general') {
      const milestones = require('./utils/milestones');
      const translate = require('./utils/translate');
      milestoneSettings = await milestones.getMilestoneSettings(id);
      const memberCount = req.guildMeta?.approximate_member_count ?? null;
      milestoneNext = memberCount !== null ? (await milestones.nextMilestone(id, memberCount)).next : null;
      translateSettings = await translate.getTranslateSettings(id);
    }
    // Bot identity (1.16.8): stored row + live member state + prefix for
    // the tab. A failed live fetch leaves identity null instead of
    // breaking the page — the tab still renders its forms.
    if (module === 'identity') {
      const { getIdentityView } = require('./utils/dashboardIdentity');
      identity = await getIdentityView(id, { rest: botRest() }).catch(() => null);
    }
    // Temp VC hubs (1.16.17): the legacy single hub is migrated into the
    // hubs table first, so the tab lists it too. A failed load leaves the
    // list empty instead of breaking the page — the add form still renders.
    if (module === 'tempvc') {
      const { listHubs, migrateLegacyHub } = require('./utils/tempvc');
      try {
        await migrateLegacyHub(id, settings);
        tempvcHubs = await listHubs(id);
      } catch { tempvcHubs = []; }
    }
    // 1.7.x / 1.8.x tabs: events, wordle (games), slowmode (moderation),
    // status roles (roles), built embeds, past polls, ticket ratings,
    // invite rewards, inactive members (analytics).
    if (module === 'events') {
      const events = require('./utils/scheduledEvents');
      scheduledEventsList = await events.listUpcomingEvents(id, 20);
      for (const ev of scheduledEventsList) ev.rsvpCounts = await events.getRsvpCounts(ev.id);
    }
    if (module === 'games') {
      const wordle = require('./utils/wordle');
      wordleLeaderboard = await wordle.getWordleLeaderboard(id, 10);
      wordleToday = wordle.dailyWord(id, new Date());
    }
    if (module === 'moderation') {
      const { listSchedules } = require('./utils/slowmode');
      slowmodeSchedules = await listSchedules(id).catch(() => []);
    }
    if (module === 'roles') {
      const { getStatusRoles } = require('./utils/statusRoles');
      statusRoleRules = await getStatusRoles(id);
    }
    if (module === 'embeds') {
      const { listEmbeds } = require('./utils/customEmbeds');
      builtEmbeds = await listEmbeds(id, 50);
      // 2.0.0 (H-01): embed_json arrives already parsed — normalize so the
      // template reads fields off an object instead of JSON.parse()ing it.
      for (const b of builtEmbeds) b.embed_json = parseJsonObject(b.embed_json);
    }
    if (module === 'polls') {
      pastPolls = await db.query('SELECT * FROM polls WHERE guild_id = ? ORDER BY created_at DESC LIMIT 20', [id]) || [];
      for (const p of pastPolls) {
        // 1.17.0: same double-parse bug as polls.js — mysql2 already parses
        // JSON columns, so a blind JSON.parse() threw and the catch wiped
        // options/votes/finalCounts (the dashboard showed no options and
        // 0 votes for every poll). Accept both shapes.
        p.options = parseJsonArray(p.options);
        p.votes = parseJsonObject(p.votes);
        p.finalCounts = p.final_counts == null ? null : parseJsonArray(p.final_counts, null);
      }
      // 1.16.23: interactive poll stats — group voters by the option they
      // picked and resolve each voter to a "Name (id)" label (same
      // resolveGuildMemberLabels as the Birthdays tab). One resolve call
      // covers all polls on the page; votes for an option index that no
      // longer exists are skipped, and unresolvable IDs fall back to the
      // raw ID — never crash the page.
      const voterIds = [];
      for (const p of pastPolls) {
        for (const [userId, idx] of Object.entries(p.votes || {})) {
          if (Number.isInteger(idx) && idx >= 0 && idx < (p.options || []).length) voterIds.push(userId);
        }
      }
      const pollLabels = voterIds.length
        ? await resolveGuildMemberLabels(id, voterIds).catch(() => new Map())
        : new Map();
      for (const p of pastPolls) {
        const groups = (p.options || []).map(() => []);
        for (const [userId, idx] of Object.entries(p.votes || {})) {
          if (Number.isInteger(idx) && idx >= 0 && idx < groups.length) {
            groups[idx].push(pollLabels.get(String(userId)) || String(userId));
          }
        }
        p.votersByOption = groups;
      }
    }
    if (module === 'tickets') {
      const { getRatingStats } = require('./utils/ticketRatings');
      ticketRatingStats = await getRatingStats(id);
    }
    // Transcripts (2.2.4): this server's closed tickets only. The helper
    // is declared with the staff transcripts routes below (function
    // declarations hoist; it only runs at request time). guildId is always
    // the guild from the URL — already vetted by requireGuildAccess — so
    // the list can never show another server's transcripts. Backfill runs
    // inside the helper, same as the staff page.
    if (module === 'transcripts') {
      transcriptQuery = (req.query.q || '').trim();
      ({ rows: transcripts, capped: transcriptsCapped } = await listTranscripts({ guildId: id, q: transcriptQuery }));
    }
    if (module === 'invites') {
      const { getInviteRewards } = require('./utils/inviteRewards');
      inviteRewardList = await getInviteRewards(id);
    }
    if (module === 'analytics') {
      // Inactive members (1.8.8): full count via the REST member list
      // (first 1,000 members — the API page size). Best effort; a missing
      // bot token or a huge server leaves it null instead of breaking
      // the page.
      try {
        const { findInactiveMembers } = require('./utils/reengage');
        const res = await discordApi.get(`/guilds/${id}/members?limit=1000`, { headers: botHeaders() }).catch(() => null);
        const list = res?.data || [];
        const map = new Map();
        for (const m of list) map.set(m.user.id, { id: m.user.id, user: { bot: !!m.user.bot }, joinedAt: m.joined_at ? new Date(m.joined_at) : null });
        inactiveMembers = await findInactiveMembers({ id, members: { fetch: async () => map, cache: map } }, settings.reengageDays || 30);
      } catch { inactiveMembers = null; }
    }
  }
  // 1.16.20: log channels — loaded for every module (getLogChannels no-ops
  // to all-null when the DB is down, so this is safe outside the db block).
  const logChannelsUtils = require('./utils/logChannels');
  logChannels = await logChannelsUtils.getLogChannels(id);
  logChannelsEffective = await logChannelsUtils.getEffectiveChannels(id, logChannels);
  logChannelTypes = logChannelsUtils.LOG_TYPES;
  res.render('settings', {
    user: req.session.user, guild: req.guildMeta, module, settings,
    // 2.0.8: package version as a cache-buster (?v=) on the page's JS —
    // Cloudflare + browsers cache /js/* for 4h, so after a deploy the tab
    // kept running the previous release's scripts and the new feature
    // silently did not appear. A new version means new script URLs, so
    // the browser must fetch fresh.
    version: require('../package.json').version,
    channels, roles, streamers, tickets, gameServers, applicationForms, pendingApplications, inviteLeaderboard, inviteStats, automodSettings, automodActions, suggestions, premiumSettings, shopItems, customCommands, faqs, scheduledMessages, countingSettings, birthdays, reactionRoleMappings, analyticsData, giveaways, aiUsage, aiConfigured, mcWidgets, voiceStats, voiceRate, colorRoles, modmailThreads, modmailBlocks, playlists, triviaSettings, triviaLeaderboard, roleMenus, milestoneSettings, milestoneNext, translateSettings, ticketPanels, inviteRoleRules, prestigeLeaderboard, countdowns, emojis, workJobs, recentRobs, tempBans, lotteryStatus, lotteryDraws, serverRules, identity, inviteUrl: inviteUrl(),
    saved: req.query.saved === '1', isStaff: await staffFlag(req),
    commandCatalog: COMMAND_CATALOG,
    scheduledEventsList, wordleLeaderboard, wordleToday, slowmodeSchedules, statusRoleRules, builtEmbeds, pastPolls, ticketRatingStats, inviteRewardList, inactiveMembers,
    threadOverrides, pendingConfessions, tempRoles, xpShopItems,
    commandToggles: db.isEnabled() ? (await db.query('SELECT command_name, enabled FROM command_toggles WHERE guild_id = ?', [id]) || []) : [],
    tempvcHubs, logChannels, logChannelsEffective, logChannelTypes,
    transcripts, transcriptQuery, transcriptsCapped,
    commonTimezones: scheduledMessagesUtil.COMMON_TIMEZONES,
    wizardState,
    wizardProgress: wizardState ? setupWizard.progress(wizardState) : null,
    wizardCurrentTitle: wizardState
      ? (setupWizard.stepById(wizardState.currentStep)?.title || 'Summary')
      : null,
  });
});

// --- JSON API (same auth + per-guild checks) ------------------------------------
app.get('/api/guilds/:id/settings', requireAuth, requireGuildAccess, async (req, res) => {
  res.json(await getGuildSettings(req.params.id));
});

app.post('/api/guilds/:id/settings', requireAuth, requireGuildAccess, async (req, res) => {
  const body = req.body || {};
  // No-JS fallback: a plain form POST sends urlencoded data — checkboxes
  // arrive as 'on' instead of JSON true. Normalize, and redirect back to
  // the settings page with ?saved=1 instead of returning JSON.
  const isFormPost = req.is('application/x-www-form-urlencoded');
  for (const k of ['serverStatsEnabled', 'levelUpMessages', 'welcomeEnabled', 'goodbyeEnabled', 'verificationEnabled', 'welcomeImageEnabled', 'welcomeImageOnly', 'aiEnabled', 'modmailEnabled', 'djEnabled', 'djOnlySkip', 'music247Enabled', 'robberyEnabled', 'newMemberLinkEnabled', 'welcomeDmEnabled', 'antinukeEnabled', 'afkVoiceEnabled', 'afkAutocreateEnabled', 'reengageEnabled', 'ephemeralCommands']) if (body[k] === 'on') body[k] = 'true';
  const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const channelIds = new Set(channels.map((c) => c.id));
  const roleIds = new Set(roles.map((r) => r.id));
  const patch = {};
  // M-13: values that fail validation are collected in `rejected` and
  // the save is refused with a 400 naming them — previously they were
  // silently dropped from the patch while the save still returned
  // { ok: true }, so the user believed the change had landed.
  const rejected = [];
  const rejectOnce = (key) => { if (!rejected.includes(key)) rejected.push(key); };
  const setChannel = (key, value) => { if (value === '' || channelIds.has(value)) patch[key] = value || ''; else rejectOnce(key); };
  const setRole = (key, value) => { if (value === '' || roleIds.has(value)) patch[key] = value || ''; else rejectOnce(key); };
  const setInt = (key, value, min, max) => {
    const n = parseInt(value, 10);
    if (!Number.isNaN(n) && n >= min && n <= max) patch[key] = n;
    else rejectOnce(key);
  };
  // welcomeChannelId is handled once, in the Welcome/goodbye block below
  // (it used to be set twice in this handler — same value, dead repeat).
  if ('logChannelId' in body) setChannel('logChannelId', body.logChannelId);
  if ('ticketCategoryId' in body) setChannel('ticketCategoryId', body.ticketCategoryId);
  if ('ticketLogChannelId' in body) setChannel('ticketLogChannelId', body.ticketLogChannelId);
  if ('ticketSupportRoleId' in body) setRole('ticketSupportRoleId', body.ticketSupportRoleId);
  // 1.16.21: global ping roles for the default ticket panel — several
  // roles, pinged in the new ticket channel when a ticket is opened.
  // Accepts an array (JSON post / multi-select) or a single id (plain
  // form post); unknown ids are dropped, an empty selection clears.
  if ('ticketPingRoleIds' in body) {
    const list = Array.isArray(body.ticketPingRoleIds) ? body.ticketPingRoleIds : (body.ticketPingRoleIds ? [body.ticketPingRoleIds] : []);
    const valid = [...new Set(list.map((r) => String(r)).filter((r) => roleIds.has(r)))];
    if (valid.length !== list.length) rejectOnce('ticketPingRoleIds');
    patch.ticketPingRoleIds = valid;
  }
  if ('ticketButtonLabel' in body) {
    const { validateTicketButtonLabel } = require('./utils/tickets');
    const err = validateTicketButtonLabel(body.ticketButtonLabel);
    if (err) return res.status(400).json({ error: err });
    patch.ticketButtonLabel = String(body.ticketButtonLabel ?? '').trim();
  }
  if ('djRoleId' in body) setRole('djRoleId', body.djRoleId);
  // DJ mode (1.11.1): on/off + whether only the control commands are gated.
  if ('djEnabled' in body) {
    const want = body.djEnabled === true || body.djEnabled === 'true';
    if (want) {
      const current = await getGuildSettings(req.params.id);
      const roleId = ('djRoleId' in body) ? (body.djRoleId || '') : current.djRoleId;
      if (!roleId) return res.status(400).json({ error: 'Set a DJ role before enabling DJ mode.' });
    }
    patch.djEnabled = want;
  }
  if ('djOnlySkip' in body) patch.djOnlySkip = body.djOnlySkip === true || body.djOnlySkip === 'true';
  // Prestige role (1.11.4): granted when a member prestiges.
  if ('prestigeRoleId' in body) setRole('prestigeRoleId', body.prestigeRoleId);
  if ('warnThreshold' in body) {
    const n = parseInt(body.warnThreshold, 10);
    if (!Number.isNaN(n) && n >= 0 && n <= 100) patch.warnThreshold = n || null;
    else rejectOnce('warnThreshold');
  }
  if ('warnAction' in body) {
    if (['timeout', 'kick', 'ban', ''].includes(body.warnAction)) patch.warnAction = body.warnAction || null;
    else rejectOnce('warnAction');
  }
  if ('embedColor' in body) {
    if ((/^#[0-9a-fA-F]{6}$/.test(body.embedColor) || body.embedColor === '')) patch.embedColor = body.embedColor;
    else rejectOnce('embedColor');
  }
  // L-14: Boolean("false") is true — use the same === true || === 'true'
  // test as every neighbouring boolean.
  if ('serverStatsEnabled' in body) patch.serverStatsEnabled = body.serverStatsEnabled === true || body.serverStatsEnabled === 'true';
  if ('levelUpMessages' in body) patch.levelUpMessages = body.levelUpMessages === true || body.levelUpMessages === 'true';
  if ('applicationReviewerRoleId' in body) setRole('applicationReviewerRoleId', body.applicationReviewerRoleId);
  if ('inviteLogChannelId' in body) setChannel('inviteLogChannelId', body.inviteLogChannelId);
  if ('inviteMinAccountAgeDays' in body) setInt('inviteMinAccountAgeDays', body.inviteMinAccountAgeDays, 0, 365);
  if ('liveChannelNameTemplate' in body) {
    const err = validateTemplate(body.liveChannelNameTemplate);
    if (err) return res.status(400).json({ error: err });
    patch.liveChannelNameTemplate = body.liveChannelNameTemplate;
  }
  // Thread archive (1.6.1) + confessions (1.6.4) + birthday role (1.6.5) + streaks (1.6.3).
  if ('threadArchiveMinutes' in body) setInt('threadArchiveMinutes', body.threadArchiveMinutes, 0, 10080);
  if ('confessionsEnabled' in body) patch.confessionsEnabled = body.confessionsEnabled === true || body.confessionsEnabled === 'true';
  if ('confessionsChannelId' in body) setChannel('confessionsChannelId', body.confessionsChannelId);
  if ('confessionsRequireApproval' in body) patch.confessionsRequireApproval = body.confessionsRequireApproval === true || body.confessionsRequireApproval === 'true';
  if ('birthdayRoleId' in body) setRole('birthdayRoleId', body.birthdayRoleId);
  if ('streakBonusPerDay' in body) setInt('streakBonusPerDay', body.streakBonusPerDay, 0, 500);
  if ('streakMilestoneBonuses' in body && typeof body.streakMilestoneBonuses === 'string') {
    try { const parsed = JSON.parse(body.streakMilestoneBonuses); if (parsed && typeof parsed === 'object') patch.streakMilestoneBonuses = parsed; else rejectOnce('streakMilestoneBonuses'); } catch { rejectOnce('streakMilestoneBonuses'); }
  }
  // Anti-ghost-ping (1.5.3).
  if ('ghostpingEnabled' in body) patch.ghostpingEnabled = body.ghostpingEnabled === true || body.ghostpingEnabled === 'true';
  if ('ghostpingChannelId' in body) setChannel('ghostpingChannelId', body.ghostpingChannelId);
  // AI chat (1.4.1) + modmail (1.4.6).
  if ('aiEnabled' in body) patch.aiEnabled = body.aiEnabled === true || body.aiEnabled === 'true';
  if ('aiChannelId' in body) setChannel('aiChannelId', body.aiChannelId);
  if ('modmailEnabled' in body) patch.modmailEnabled = body.modmailEnabled === true || body.modmailEnabled === 'true';
  if ('modmailCategoryId' in body) {
    const v = body.modmailCategoryId;
    if (v === '' || channels.some((c) => c.id === v && c.type === 4)) patch.modmailCategoryId = v || '';
    else rejectOnce('modmailCategoryId');
  }
  if ('voiceXpPerMinute' in body) setInt('voiceXpPerMinute', body.voiceXpPerMinute, 0, 100);
  // Welcome / goodbye (channel must exist in this server; message ≤2000 chars).
  if ('welcomeChannelId' in body) setChannel('welcomeChannelId', body.welcomeChannelId);
  if ('welcomeMessage' in body) {
    if (typeof body.welcomeMessage === 'string' && body.welcomeMessage.length <= 2000) patch.welcomeMessage = body.welcomeMessage;
    else rejectOnce('welcomeMessage');
  }
  if ('welcomeEnabled' in body) patch.welcomeEnabled = body.welcomeEnabled === true || body.welcomeEnabled === 'true';
  // Welcome images (1.3.6): card image alongside (or instead of) the embed.
  if ('welcomeImageEnabled' in body) patch.welcomeImageEnabled = body.welcomeImageEnabled === true || body.welcomeImageEnabled === 'true';
  if ('welcomeImageOnly' in body) patch.welcomeImageOnly = body.welcomeImageOnly === true || body.welcomeImageOnly === 'true';
  if ('goodbyeChannelId' in body) setChannel('goodbyeChannelId', body.goodbyeChannelId);
  if ('goodbyeMessage' in body) {
    if (typeof body.goodbyeMessage === 'string' && body.goodbyeMessage.length <= 2000) patch.goodbyeMessage = body.goodbyeMessage;
    else rejectOnce('goodbyeMessage');
  }
  if ('goodbyeEnabled' in body) patch.goodbyeEnabled = body.goodbyeEnabled === true || body.goodbyeEnabled === 'true';
  if ('suggestionChannelId' in body) setChannel('suggestionChannelId', body.suggestionChannelId);
  // Verification gate (1.2.1).
  if ('verificationEnabled' in body) patch.verificationEnabled = body.verificationEnabled === true || body.verificationEnabled === 'true';
  if ('verificationChannelId' in body) setChannel('verificationChannelId', body.verificationChannelId);
  if ('verificationRoleId' in body) setRole('verificationRoleId', body.verificationRoleId);
  if ('verificationMode' in body) {
    if (['button', 'captcha'].includes(body.verificationMode)) patch.verificationMode = body.verificationMode;
    else rejectOnce('verificationMode');
  }
  // Temporary voice channels (1.4.0, hubs 1.16.17): the old single-hub
  // settings (tempvcCreateChannelId / tempvcCategoryId) are fallback-only
  // now — they are read by the voice handler for servers with no hub rows,
  // and migrated into tempvc_hubs the first time hubs are managed. There
  // is no UI for them anymore; hubs are added/removed via the Temp VC tab
  // (POST/DELETE /api/guilds/:id/tempvc-hubs) or /tempvc setup in Discord.
  // 24/7 music mode (1.12.1), booster role (1.12.2), robbery toggle
  // (1.12.6), new-member link block (1.12.5).
  if ('music247Enabled' in body) patch.music247Enabled = body.music247Enabled === true || body.music247Enabled === 'true';
  if ('music247ChannelId' in body) {
    const v = body.music247ChannelId;
    if (v === '' || channels.some((c) => c.id === v && c.type === 2)) patch.music247ChannelId = v || '';
    else rejectOnce('music247ChannelId');
  }
  if ('boosterRoleId' in body) setRole('boosterRoleId', body.boosterRoleId);
  if ('robberyEnabled' in body) patch.robberyEnabled = body.robberyEnabled === true || body.robberyEnabled === 'true';
  if ('newMemberLinkEnabled' in body) patch.newMemberLinkEnabled = body.newMemberLinkEnabled === true || body.newMemberLinkEnabled === 'true';
  if ('newMemberLinkDays' in body) setInt('newMemberLinkDays', body.newMemberLinkDays, 1, 90);
  // Birthdays (1.6.0) + bump reminders (1.3.0).
  // Welcome DM (1.9.3) + lottery (1.9.4) + anti-nuke (1.9.6).
  if ('welcomeDmEnabled' in body) patch.welcomeDmEnabled = body.welcomeDmEnabled === true || body.welcomeDmEnabled === 'true';
  if ('welcomeDmMessage' in body) {
    if (typeof body.welcomeDmMessage === 'string' && body.welcomeDmMessage.length <= 2000) patch.welcomeDmMessage = body.welcomeDmMessage;
    else rejectOnce('welcomeDmMessage');
  }
  if ('lotteryTicketPrice' in body) setInt('lotteryTicketPrice', body.lotteryTicketPrice, 10, 10000);
  if ('lotteryChannelId' in body) setChannel('lotteryChannelId', body.lotteryChannelId);
  if ('antinukeEnabled' in body) patch.antinukeEnabled = body.antinukeEnabled === true || body.antinukeEnabled === 'true';
  if ('antinukeAction' in body) {
    if (['kick', 'ban', 'lockdown'].includes(body.antinukeAction)) patch.antinukeAction = body.antinukeAction;
    else rejectOnce('antinukeAction');
  }
  if ('antinukeThreshold' in body) setInt('antinukeThreshold', body.antinukeThreshold, 1, 20);
  if ('antinukeLogChannelId' in body) setChannel('antinukeLogChannelId', body.antinukeLogChannelId);
  if ('antinukeWhitelistRoles' in body) {
    if (Array.isArray(body.antinukeWhitelistRoles)) {
      const valid = body.antinukeWhitelistRoles.filter((r) => roleIds.has(r));
      if (valid.length !== body.antinukeWhitelistRoles.length) rejectOnce('antinukeWhitelistRoles');
      patch.antinukeWhitelistRoles = valid;
    } else rejectOnce('antinukeWhitelistRoles');
  }
  if ('birthdayChannelId' in body) setChannel('birthdayChannelId', body.birthdayChannelId);
  if ('birthdayAnnounceHour' in body) setInt('birthdayAnnounceHour', body.birthdayAnnounceHour, 0, 23);
  if ('bumpChannelId' in body) setChannel('bumpChannelId', body.bumpChannelId);
  // 1.7.x / 1.8.x settings: level-up announcement channel (1.8.3), AFK
  // voice (1.7.4), image starboard (1.7.5), AFK auto-create (1.8.5),
  // auto-publish (1.8.7), re-engagement (1.8.8).
  if ('levelupChannelId' in body) setChannel('levelupChannelId', body.levelupChannelId);
  if ('afkVoiceEnabled' in body) patch.afkVoiceEnabled = body.afkVoiceEnabled === true || body.afkVoiceEnabled === 'true';
  if ('afkVoiceMinutes' in body) setInt('afkVoiceMinutes', body.afkVoiceMinutes, 5, 1440);
  if ('afkVoiceChannelId' in body) {
    const v = body.afkVoiceChannelId;
    if (v === '' || channels.some((c) => c.id === v && c.type === 2)) patch.afkVoiceChannelId = v || '';
    else rejectOnce('afkVoiceChannelId');
  }
  if ('afkVoiceExemptRoleId' in body) setRole('afkVoiceExemptRoleId', body.afkVoiceExemptRoleId);
  if ('imageStarboardChannelId' in body) setChannel('imageStarboardChannelId', body.imageStarboardChannelId);
  if ('imageStarboardThreshold' in body) setInt('imageStarboardThreshold', body.imageStarboardThreshold, 1, 25);
  if ('afkAutocreateEnabled' in body) patch.afkAutocreateEnabled = body.afkAutocreateEnabled === true || body.afkAutocreateEnabled === 'true';
  // 2.1.8: ephemeral command replies toggle (General settings).
  if ('ephemeralCommands' in body) patch.ephemeralCommands = body.ephemeralCommands === true || body.ephemeralCommands === 'true';
  // 2.2.16: NSFW auto-delete minutes (0 = never).
  if ('nsfwDeleteMinutes' in body) setInt('nsfwDeleteMinutes', body.nsfwDeleteMinutes, 0, 10080);
  if ('afkChannelId' in body) {
    const v = body.afkChannelId;
    if (v === '' || channels.some((c) => c.id === v && c.type === 2)) patch.afkChannelId = v || '';
    else rejectOnce('afkChannelId');
  }
  if ('afkMaxUsers' in body) setInt('afkMaxUsers', body.afkMaxUsers, 1, 99);
  if ('autopublishChannels' in body) {
    if (Array.isArray(body.autopublishChannels)) {
      const valid = body.autopublishChannels.filter((c) => channelIds.has(c) && channels.some((ch) => ch.id === c && ch.type === 5));
      if (valid.length !== body.autopublishChannels.length) rejectOnce('autopublishChannels');
      patch.autopublishChannels = valid;
    } else rejectOnce('autopublishChannels');
  }
  if ('reengageEnabled' in body) patch.reengageEnabled = body.reengageEnabled === true || body.reengageEnabled === 'true';
  if ('reengageDays' in body) setInt('reengageDays', body.reengageDays, 7, 180);
  if ('reengageChannelId' in body) setChannel('reengageChannelId', body.reengageChannelId);
  if ('levelRoles' in body) {
    if (body.levelRoles && typeof body.levelRoles === 'object') {
      const clean = {};
      let dropped = false;
      for (const [lvl, roleId] of Object.entries(body.levelRoles)) {
        const n = parseInt(lvl, 10);
        if (!Number.isNaN(n) && n > 0 && roleIds.has(roleId)) clean[n] = roleId;
        else dropped = true;
      }
      if (dropped) rejectOnce('levelRoles');
      patch.levelRoles = clean;
    } else rejectOnce('levelRoles');
  }
  // M-13: refuse the whole save rather than silently dropping the bad
  // fields and reporting success — nothing is saved, so the user can fix
  // the named fields and retry.
  if (rejected.length) return res.status(400).json({ error: `Invalid value for: ${rejected.join(', ')} — nothing was saved.` });
  const { saved, settings } = await setGuildSettings(req.params.id, patch);
  if (!saved) return res.status(503).json({ error: 'Settings saved in memory only — MySQL is not connected.' });
  if (isFormPost) {
    const back = (req.get('Referer') || `/guilds/${req.params.id}`).split('?')[0];
    return res.redirect(`${back}?saved=1`);
  }
  res.json({ ok: true, settings });
});

// --- Settings backup/export (3.1.0) ------------------------------------------
// One-click JSON export of this guild's guild_settings config, and an
// import with validation + preview/confirm. Same gating as every
// per-server route (requireAuth + requireGuildAccess = Manage Guild
// in the TARGET guild, so importing another server's export here is
// allowed exactly when the importer manages this server). Only
// guildSettings.DEFAULTS keys are exportable/importable
// (utils/settingsBackup.js) — unknown keys, type mismatches, and
// secret-looking keys refuse the whole import with the keys named.
// Preview applies nothing; import re-validates from scratch (the
// preview result is never trusted) and is audit-logged.
app.get('/api/guilds/:id/settings/export', requireAuth, requireGuildAccess, async (req, res) => {
  const { buildExport } = require('./utils/settingsBackup');
  const settings = await getGuildSettings(req.params.id);
  const payload = buildExport({
    guildId: req.params.id,
    guildName: req.guildMeta?.name || '',
    settings,
    appVersion: require('../package.json').version,
  });
  await staffUtils.audit(actorId(req), 'settings.export', req.params.id, `${Object.keys(payload.settings).length} settings`).catch(() => {});
  const filename = `oracle-raven-settings-${req.params.id}-${payload.exportedAt.slice(0, 10)}.json`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.json(payload);
});

// Shared preview/import validation: current settings for the diff,
// plus warnings for channel/role ids that don't exist in this guild
// (cross-guild imports). Returns the validateImport result with the
// id warnings merged in.
async function validateSettingsImport(req) {
  const { validateImport, idWarnings } = require('./utils/settingsBackup');
  const payload = req.body?.payload ?? req.body;
  const current = await getGuildSettings(req.params.id);
  const result = validateImport(payload, current);
  if (result.ok) {
    const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
    result.warnings.push(...idWarnings(result.settings, {
      channelIds: new Set(channels.map((c) => c.id)),
      roleIds: new Set(roles.map((r) => r.id)),
    }));
    if (result.source.guildId && result.source.guildId !== req.params.id) {
      result.warnings.push(`This export came from a different server (${result.source.guildName || result.source.guildId}) — channel/role ids above may need re-pointing after import.`);
    }
  }
  return result;
}

app.post('/api/guilds/:id/settings/import/preview', requireAuth, requireGuildAccess, async (req, res) => {
  const result = await validateSettingsImport(req);
  res.status(result.ok ? 200 : 400).json({
    ok: result.ok,
    errors: result.errors,
    warnings: result.warnings,
    diff: result.diff,
    unchanged: result.unchanged,
    source: result.source,
  });
});

app.post('/api/guilds/:id/settings/import', requireAuth, requireGuildAccess, async (req, res) => {
  if (req.body?.confirm !== true) {
    return res.status(400).json({ error: 'Import not confirmed — preview the file first, then confirm.' });
  }
  const result = await validateSettingsImport(req);
  if (!result.ok) return res.status(400).json({ ok: false, errors: result.errors, warnings: result.warnings });
  const { saved } = await setGuildSettings(req.params.id, result.settings);
  if (!saved) return res.status(503).json({ error: 'Settings saved in memory only — MySQL is not connected, so the import would be lost on restart. Nothing was applied durably.' });
  const changedKeys = result.diff.map((d) => d.key);
  await staffUtils.audit(
    actorId(req),
    'settings.import',
    req.params.id,
    `from guild=${result.source.guildId || 'unknown'} exportedAt=${result.source.exportedAt || 'unknown'} changed=${changedKeys.length} unchanged=${result.unchanged} keys=${changedKeys.join(',').slice(0, 300)}`,
  ).catch(() => {});
  res.json({
    ok: true,
    changed: changedKeys.length,
    unchanged: result.unchanged,
    diff: result.diff,
    warnings: result.warnings,
    source: result.source,
  });
});

// --- Bot identity (1.16.8): per-server nickname/avatar/prefix --------------
// Same auth as every other per-server route: a Discord login with Manage
// Guild in this server (requireGuildAccess). Local dashboard accounts never
// get guild access (1.16.6), so they cannot reach these routes either.
// The avatar picture and the prefix are dashboard-only; the nickname can
// also be changed with /botidentity in Discord.
app.post('/api/guilds/:id/identity', requireAuth, requireGuildAccess, async (req, res) => {
  try {
    const { setIdentity } = require('./utils/dashboardIdentity');
    const result = await setIdentity(req.params.id, req.body || {}, { rest: botRest() });
    if (req.is('application/x-www-form-urlencoded')) return res.redirect(`/guilds/${req.params.id}/identity?saved=1`);
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[dashboard] identity save failed:', err.message);
    res.status(400).json({ error: err.message });
  }
});

// Avatar upload: the browser POSTs the raw image bytes (Content-Type is
// the file's MIME type) — no multipart dependency. express.raw parses it;
// the global json/urlencoded parsers skip non-JSON/form bodies, so the
// bytes arrive untouched.
app.post('/api/guilds/:id/identity/avatar', requireAuth, requireGuildAccess, express.raw({ type: 'image/*', limit: '8mb' }), async (req, res) => {
  try {
    const { uploadAvatar } = require('./utils/dashboardIdentity');
    const result = await uploadAvatar(req.params.id, req.body, { rest: botRest() });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[dashboard] identity avatar upload failed:', err.message);
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/guilds/:id/identity/avatar/reset', requireAuth, requireGuildAccess, async (req, res) => {
  try {
    const { resetAvatar } = require('./utils/dashboardIdentity');
    const result = await resetAvatar(req.params.id, { rest: botRest() });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[dashboard] identity avatar reset failed:', err.message);
    res.status(400).json({ error: err.message });
  }
});

// --- Welcome image preview (1.3.6) ---------------------------------------------
// Generates a sample card (sample avatar/name) so admins can see the look
// before enabling it. Returns a PNG.
app.get('/api/guilds/:id/welcome-preview', requireAuth, requireGuildAccess, async (req, res) => {
  const { generateWelcomeCard, canvasAvailable } = require('./utils/welcomeCard');
  if (!canvasAvailable) return res.status(503).json({ error: 'Canvas is not installed on the host — welcome images are unavailable.' });
  const guild = await discordApi.get(`/guilds/${req.params.id}`, { headers: botHeaders() }).catch(() => null);
  const buf = await generateWelcomeCard({
    username: 'Ace',
    avatarUrl: null,
    serverName: guild?.data?.name || 'Your Server',
    memberCount: 42,
  }).catch(() => null);
  if (!buf) return res.status(500).json({ error: 'Card generation failed.' });
  res.setHeader('Content-Type', 'image/png');
  res.send(buf);
});

// --- Rank card preview (1.8.9) -------------------------------------------------
// Generates a sample rank card (sample avatar/name/stats) so admins can see
// the look. Returns a PNG.
app.get('/api/guilds/:id/rankcard-preview', requireAuth, requireGuildAccess, async (req, res) => {
  const { generateRankCard, canvasAvailable } = require('./utils/rankCard');
  if (!canvasAvailable) return res.status(503).json({ error: 'Canvas is not installed on the host — rank card images are unavailable.' });
  const buf = await generateRankCard({
    avatarUrl: null,
    username: 'Ace',
    level: 12,
    xp: 340,
    xpToNext: 500,
    rank: 3,
    totalMessages: 1284,
  }).catch(() => null);
  if (!buf) return res.status(500).json({ error: 'Card generation failed.' });
  res.setHeader('Content-Type', 'image/png');
  res.send(buf);
});

// --- Event scheduler API (1.7.2) ------------------------------------------------
// Create an event from the dashboard (posts the embed + RSVP buttons via
// the REST API, same as /event create) and cancel one.
app.post('/api/guilds/:id/events', requireAuth, requireGuildAccess, async (req, res) => {
  const { title, description, channelId, startsAt } = req.body || {};
  if (!title || typeof title !== 'string' || title.length > 256) return res.status(400).json({ error: 'A title (max 256 chars) is required.' });
  if (!channelId || !startsAt || Number.isNaN(new Date(startsAt).getTime())) return res.status(400).json({ error: 'A channel and a valid start time are required.' });
  if (new Date(startsAt) <= new Date()) return res.status(400).json({ error: 'The start time must be in the future.' });
  const events = require('./utils/scheduledEvents');
  const eventId = await events.createEvent(req.params.id, channelId, title, description || null, new Date(startsAt), req.session.user?.id || null);
  if (!eventId) return res.status(503).json({ error: 'Could not save the event — the database is unavailable.' });
  const event = await events.getEvent(eventId);
  const msgRes = await discordApi.post(`/channels/${channelId}/messages`, {
    embeds: [events.eventEmbed(event, { going: 0, maybe: 0, not_going: 0 }).toJSON()],
    components: [events.eventRow(eventId).toJSON()],
  }, { headers: botHeaders() }).catch(() => null);
  if (!msgRes?.data?.id) return res.status(502).json({ error: 'Event saved but the message could not be posted — check the bot can send in that channel.' });
  await db.query('UPDATE scheduled_events SET message_id = ? WHERE id = ?', [msgRes.data.id, eventId]);
  res.json({ ok: true, id: eventId });
});

app.post('/api/guilds/:id/events/:eventId/cancel', requireAuth, requireGuildAccess, async (req, res) => {
  const events = require('./utils/scheduledEvents');
  const event = await events.getEvent(Number(req.params.eventId));
  if (!event || event.guild_id !== req.params.id) return res.status(404).json({ error: 'Event not found in this server.' });
  await events.cancelEvent(event.id);
  if (event.message_id) {
    await discordApi.delete(`/channels/${event.channel_id}/messages/${event.message_id}`, { headers: botHeaders() }).catch(() => {});
  }
  res.json({ ok: true });
});

// --- Slowmode schedules API (1.7.3) ----------------------------------------------
app.post('/api/guilds/:id/slowmode-schedules', requireAuth, requireGuildAccess, async (req, res) => {
  const { channelId, daySeconds, nightSeconds, nightStart, nightEnd } = req.body || {};
  const day = parseInt(daySeconds, 10);
  const night = parseInt(nightSeconds, 10);
  const start = parseInt(nightStart, 10);
  const end = parseInt(nightEnd, 10);
  if (!channelId || [day, night, start, end].some((n) => Number.isNaN(n))) return res.status(400).json({ error: 'Channel, day/night seconds and night start/end hours are required.' });
  if (day < 0 || day > 21600 || night < 0 || night > 21600) return res.status(400).json({ error: 'Slowmode seconds must be 0–21600.' });
  if (start < 0 || start > 23 || end < 0 || end > 23) return res.status(400).json({ error: 'Night hours must be 0–23.' });
  const { setSchedule } = require('./utils/slowmode');
  await setSchedule(req.params.id, channelId, { name: 'default', daySeconds: day, nightSeconds: night, nightStart: start, nightEnd: end });
  res.json({ ok: true });
});

app.post('/api/guilds/:id/slowmode-schedules/:channelId/remove', requireAuth, requireGuildAccess, async (req, res) => {
  const { removeSchedule } = require('./utils/slowmode');
  await removeSchedule(req.params.id, req.params.channelId);
  res.json({ ok: true });
});

// --- Status roles API (1.7.6) ----------------------------------------------------
app.post('/api/guilds/:id/statusroles', requireAuth, requireGuildAccess, async (req, res) => {
  const { triggerText, roleId } = req.body || {};
  if (!triggerText || typeof triggerText !== 'string' || triggerText.length > 128) return res.status(400).json({ error: 'Trigger text (max 128 chars) is required.' });
  if (!roleId) return res.status(400).json({ error: 'A role is required.' });
  const { addStatusRole } = require('./utils/statusRoles');
  await addStatusRole(req.params.id, triggerText, roleId, req.session.user?.id || null);
  res.json({ ok: true });
});

app.post('/api/guilds/:id/statusroles/:trigger/remove', requireAuth, requireGuildAccess, async (req, res) => {
  const triggerText = decodeURIComponent(req.params.trigger || '');
  if (!triggerText) return res.status(400).json({ error: 'Trigger text is required.' });
  const { removeStatusRole } = require('./utils/statusRoles');
  await removeStatusRole(req.params.id, triggerText);
  res.json({ ok: true });
});

// --- Invite rewards API (1.8.4) --------------------------------------------------
app.post('/api/guilds/:id/inviterewards', requireAuth, requireGuildAccess, async (req, res) => {
  const { invites, type, roleId, coins } = req.body || {};
  const n = parseInt(invites, 10);
  if (Number.isNaN(n) || n < 1 || n > 10000) return res.status(400).json({ error: 'Invites must be 1–10000.' });
  if (type !== 'role' && type !== 'coins') return res.status(400).json({ error: 'Type must be role or coins.' });
  if (type === 'role' && !roleId) return res.status(400).json({ error: 'A role is required for role rewards.' });
  if (type === 'coins' && (!coins || parseInt(coins, 10) < 1)) return res.status(400).json({ error: 'A coin amount is required for coin rewards.' });
  const { addInviteReward } = require('./utils/inviteRewards');
  await addInviteReward(req.params.id, n, type, roleId || null, parseInt(coins, 10) || null, req.session.user?.id || null);
  res.json({ ok: true });
});

app.post('/api/guilds/:id/inviterewards/:invites/remove', requireAuth, requireGuildAccess, async (req, res) => {
  const { removeInviteReward } = require('./utils/inviteRewards');
  await removeInviteReward(req.params.id, parseInt(req.params.invites, 10));
  res.json({ ok: true });
});

// --- Built / sent embeds API (1.7.8, full editor 2.2.28) ----------------------
// The Embeds page lists every tracked sent embed (/embed create + dashboard
// Embed Creator sends, stored in the embeds table) and can edit ANY bot
// message by channel + message ID: the embed is loaded live from Discord,
// edited in the creator-form shape, and PATCHed back in place. Components
// are never sent in the PATCH, so reaction-role buttons survive an edit.

// Creator-form shape from a request body, for tracking + editing.
function embedFormFromBody(body) {
  const b = body || {};
  return {
    content: b.content || '', title: b.title || '', description: b.description || '',
    color: b.color || '#5865F2', authorName: b.authorName || '', authorIcon: b.authorIcon || '',
    footerText: b.footerText || '', footerIcon: b.footerIcon || '',
    thumbnail: b.thumbnail || '', image: b.image || '',
    fields: Array.isArray(b.fields) ? b.fields : [],
  };
}

// Track a sent embed so it shows on the Embeds page. Best-effort: a DB
// hiccup must never turn a successful Discord send into an error.
async function trackSentEmbed(guildId, channelId, messageId, body, actor) {
  try {
    const { upsertEmbedByMessage } = require('./utils/customEmbeds');
    await upsertEmbedByMessage(guildId, channelId, messageId, embedFormFromBody(body), actor || null);
  } catch (e) { console.warn('[dashboard] could not track sent embed:', e.message); }
}

// Validate channel + message IDs and that the channel is a text channel in
// this guild. Returns { channel } or { error, status }.
async function resolveEmbedTarget(guildId, channelId, messageId) {
  if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return { status: 400, error: 'Pick a text channel.' };
  if (!messageId || !/^\d{17,20}$/.test(String(messageId))) return { status: 400, error: 'Enter a message ID (17–20 digits).' };
  const { channels } = await guildChannelsRoles(guildId).catch(() => ({ channels: [] }));
  const channel = channels.find((c) => c.id === String(channelId) && c.type === 0);
  if (!channel) return { status: 400, error: 'That channel does not exist in this server (or is not a text channel).' };
  return { channel };
}

// Fetch a bot-authored message for editing. Returns { message } or
// { error, status } — only the bot's own messages can be edited.
async function fetchBotMessage(channelId, messageId) {
  const msg = await discordApi.get(`/channels/${channelId}/messages/${messageId}`, { headers: botHeaders() }).catch(() => null);
  if (!msg?.data) return { status: 404, error: 'That message does not exist in that channel.' };
  if (msg.data.author?.id !== config.clientId) return { status: 400, error: "That message wasn't posted by the bot — only the bot's own embeds can be edited." };
  return { message: msg.data };
}

// Load any bot message's embed by ID (2.2.28).
app.get('/api/guilds/:id/embeds/message', requireAuth, requireGuildAccess, async (req, res) => {
  const { channelId, messageId } = req.query || {};
  const target = await resolveEmbedTarget(req.params.id, channelId, messageId);
  if (target.error) return res.status(target.status).json({ error: target.error });
  const found = await fetchBotMessage(channelId, messageId);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const embed = (found.message.embeds || [])[0] || null;
  const { discordEmbedToForm } = require('./utils/embedBuilder');
  res.json({
    ok: true, channelId: String(channelId), channelName: target.channel.name, messageId: String(messageId),
    hasEmbed: Boolean(embed), embedCount: (found.message.embeds || []).length,
    form: { content: found.message.content || '', ...discordEmbedToForm(embed) },
  });
});

// Save an edit to any bot message by ID (2.2.28). Only content + the first
// embed are replaced; buttons/components are left exactly as they are.
app.patch('/api/guilds/:id/embeds/message', requireAuth, requireGuildAccess, async (req, res) => {
  const guildId = req.params.id;
  const { channelId, messageId } = req.body || {};
  const target = await resolveEmbedTarget(guildId, channelId, messageId);
  if (target.error) return res.status(target.status).json({ error: target.error });
  const found = await fetchBotMessage(channelId, messageId);
  if (found.error) return res.status(found.status).json({ error: found.error });
  const { mergeEditedEmbed } = require('./utils/embedBuilder');
  let payload;
  try {
    payload = mergeEditedEmbed((found.message.embeds || [])[0], embedFormFromBody(req.body));
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  // Extra embeds beyond the first are kept as-is.
  const extra = (found.message.embeds || []).slice(1);
  if (extra.length) payload.embeds = [...payload.embeds, ...extra];
  try {
    await discordApi.patch(`/channels/${channelId}/messages/${messageId}`, payload, { headers: botHeaders() });
  } catch (e) {
    const detail = e.response?.data?.message || e.message || 'unknown error';
    return res.status(502).json({ error: `Discord refused the embed update (${detail}).` });
  }
  await trackSentEmbed(guildId, String(channelId), String(messageId), req.body, actorId(req));
  await staffUtils.audit(actorId(req), 'embed.edit', String(messageId), `guild=${guildId} channel=${channelId}`).catch(() => {});
  res.json({ ok: true, channelId: String(channelId), messageId: String(messageId) });
});

// Edit (form) or delete a tracked embed — updates the stored JSON and the
// live Discord message via the REST API.
app.post('/api/guilds/:id/embeds/:messageId/edit', requireAuth, requireGuildAccess, async (req, res) => {
  const { title, description, color } = req.body || {};
  const { getEmbedByMessage, updateEmbed, buildEmbedFromData } = require('./utils/customEmbeds');
  const row = await getEmbedByMessage(req.params.id, req.params.messageId);
  if (!row) return res.status(404).json({ error: 'Embed not found in this server.' });
  // 2.0.0 (H-01): getEmbedByMessage already normalizes embed_json into
  // row.data (mysql2 returns the JSON column already parsed).
  const data = row.data || {};
  if (title !== undefined) data.title = String(title).slice(0, 256);
  if (description !== undefined) data.description = String(description).slice(0, 4096);
  if (color !== undefined && (/^#[0-9a-fA-F]{6}$/.test(color) || color === '')) data.color = color || data.color;
  try {
    await discordApi.patch(`/channels/${row.channel_id}/messages/${row.message_id}`, {
      embeds: [buildEmbedFromData(data).toJSON()],
    }, { headers: botHeaders() });
  } catch (e) {
    // 2.2.28: this failure used to be swallowed and reported as success.
    const detail = e.response?.data?.message || e.message || 'unknown error';
    return res.status(502).json({ error: `Discord refused the embed update (${detail}).` });
  }
  await updateEmbed(row.id, req.params.id, data);
  res.json({ ok: true });
});

app.post('/api/guilds/:id/embeds/:messageId/delete', requireAuth, requireGuildAccess, async (req, res) => {
  const { getEmbedByMessage, deleteEmbed } = require('./utils/customEmbeds');
  const row = await getEmbedByMessage(req.params.id, req.params.messageId);
  if (!row) return res.status(404).json({ error: 'Embed not found in this server.' });
  await deleteEmbed(row.id, req.params.id);
  await discordApi.delete(`/channels/${row.channel_id}/messages/${row.message_id}`, { headers: botHeaders() }).catch(() => {});
  await staffUtils.audit(actorId(req), 'embed.delete', String(row.message_id), `guild=${req.params.id} channel=${row.channel_id}`).catch(() => {});
  res.json({ ok: true });
});

// Embed Creator for regular users (1.15.31): the same composer as the
// staff version (same form, same live preview, same shared buildEmbed()
// validation, same send path, same audit log with the sending user's
// id) — but per-server under requireAuth + requireGuildAccess instead
// of requireStaff. requireGuildAccess means: the user is a member of
// the guild AND has Manage Server permission there, and the bot is in
// the guild. So this is usable by server managers/admins, NOT by
// every member — a regular member without Manage Server gets 403.
// The guild comes from the URL (:id); a guildId in the body is ignored.
app.post('/api/guilds/:id/embed-creator', requireAuth, requireGuildAccess, async (req, res) => {
  const guildId = req.params.id;
  const { channelId } = req.body || {};
  if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Pick a text channel.' });
  let payload;
  try {
    payload = require('./utils/embedBuilder').buildEmbed(req.body || {});
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  // The channel must be a real text channel in this guild — the picker
  // only offers those, but the id comes from the client, so verify.
  const { channels } = await guildChannelsRoles(guildId).catch(() => ({ channels: [] }));
  const channel = channels.find((c) => c.id === channelId && c.type === 0);
  if (!channel) return res.status(400).json({ error: 'That channel does not exist in this server (or is not a text channel).' });
  try {
    const msg = await discordApi.post(`/channels/${channelId}/messages`, payload, { headers: botHeaders() });
    // 2.2.28: track the send so it lists on the Embeds page for editing.
    await trackSentEmbed(guildId, channelId, msg.data.id, req.body, actorId(req));
    await staffUtils.audit(actorId(req), 'embed.send', channelId, `guild=${guildId} msg=${msg.data.id} title=${payload.embeds[0].title || '(no title)'}`).catch(() => {});
    res.json({ ok: true, messageId: msg.data.id, channelId, channelName: channel.name });
  } catch (e) {
    const detail = e.response?.data?.message || e.message;
    const status = e.response?.status === 403 ? 403 : 400;
    res.status(status).json({ error: `Discord refused the send: ${detail}` });
  }
});

// Discord REST adapter for the reaction-roles routes (the dashboard has no
// bot client, so routes go through discordApi with the bot token).
function reactionRolesDiscord() {
  return {
    getMessage: async (chId, msgId) => (await discordApi.get(`/channels/${chId}/messages/${msgId}`, { headers: botHeaders() }).catch(() => null))?.data || null,
    listGuildEmojis: async (gId) => (await discordApi.get(`/guilds/${gId}/emojis`, { headers: botHeaders() }).catch(() => null))?.data || [],
    listGuildRoles: async (gId) => (await discordApi.get(`/guilds/${gId}/roles`, { headers: botHeaders() }).catch(() => null))?.data || [],
    patchMessage: async (chId, msgId, body) => { await discordApi.patch(`/channels/${chId}/messages/${msgId}`, body, { headers: botHeaders() }); },
  };
}

// --- Reaction roles API (1.15.32, bulk add 1.15.33) ---------------------------
// Add reaction-role mapping(s) from the dashboard, in the exact shape
// /reactionroles-add writes. Same gating as the rest of the settings page
// (requireAuth + requireGuildAccess = guild member with Manage Server).
// The bot reads mappings from the DB per button click, so no bot restart
// is needed — and the message's buttons are refreshed here via REST using
// the same buildRows() the bot command uses.
// Accepts either one mapping ({channelId, messageId, roleId, emojiCustom,
// emojiUnicode}) — same response shape as 1.15.32 — or a batch
// ({mappings: [...]}, at most 25 rows), which returns per-row results:
// { ok: true, results: [{index, ok, error?, ...}], saved, failed }.
// A bad row never blocks the others.
app.post('/api/guilds/:id/reaction-roles', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const body = req.body || {};
  const isBatch = Array.isArray(body.mappings);
  const rawRows = isBatch ? body.mappings : [body];
  if (!rawRows.length) return res.status(400).json({ error: 'Add at least one reaction role.' });
  if (rawRows.length > 25) return res.status(400).json({ error: 'Add at most 25 reaction roles at once.' });
  const { resolveEmojiInput, addMapping, addMappingsBatch } = require('./utils/reactionRoles');
  // Route-level checks, per row (same as the 1.15.32 single checks): id
  // shapes, emoji resolution, and the channel/role must be real in this
  // guild — the pickers only offer those, but the ids come from the client.
  const { channels, roles } = await guildChannelsRoles(guildId).catch(() => ({ channels: [], roles: [] }));
  const rows = rawRows.map((raw) => {
    const { channelId, messageId, roleId, emojiCustom, emojiUnicode, exclusive } = raw || {};
    if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return { error: 'Pick a text channel.' };
    if (!messageId || !/^\d{17,20}$/.test(String(messageId))) return { error: 'Enter a message ID (17–20 digits).' };
    if (!roleId || !/^\d{17,20}$/.test(String(roleId))) return { error: 'Pick a role.' };
    let emoji;
    try {
      emoji = resolveEmojiInput(emojiCustom, emojiUnicode);
    } catch (e) {
      return { error: e.message };
    }
    const channel = channels.find((c) => c.id === channelId && c.type === 0);
    if (!channel) return { error: 'That channel does not exist in this server (or is not a text channel).' };
    const role = roles.find((r) => r.id === roleId);
    if (!role) return { error: 'That role does not exist in this server.' };
    if (role.id === guildId) return { error: 'The @everyone role cannot be a reaction role.' };
    return { channelId, messageId, roleId, emoji, exclusive: !!exclusive, channelName: channel.name, roleName: role.name };
  });
  const discord = reactionRolesDiscord();
  if (!isBatch) {
    // Single: identical behavior to 1.15.32.
    const row = rows[0];
    if (row.error) return res.status(400).json({ error: row.error });
    try {
      await addMapping({ guildId, channelId: row.channelId, messageId: row.messageId, emoji: row.emoji, roleId: row.roleId, exclusive: row.exclusive, botUserId: config.clientId }, discord);
    } catch (e) {
      // 1.15.39: a failed save is recorded in the error log (Staff Errors
      // page) as well as the dashboard console — before this, the live
      // "could not be saved" failures left no row there at all.
      if (/could not be saved/.test(e.message || '')) {
        await errorLogger.log({ level: 'error', guildId, commandName: 'reactionroles-add', message: `Dashboard reaction-role add failed: ${e.message}`, context: { guildId, channelId: row.channelId, messageId: row.messageId, emoji: row.emoji, roleId: row.roleId } }).catch(() => {});
      }
      return res.status(e.status || 400).json({ error: e.message });
    }
    await staffUtils.audit(req.session.user.id, 'reaction-role.add', row.messageId, `guild=${guildId} channel=${row.channelId} emoji=${row.emoji} role=${row.roleId}`).catch(() => {});
    return res.json({ ok: true, messageId: row.messageId, channelId: row.channelId, channelName: row.channelName, roleName: row.roleName, emoji: row.emoji });
  }
  const validIdx = new Map();
  const helperRows = [];
  rows.forEach((row, i) => { if (!row.error) { validIdx.set(i, helperRows.length); helperRows.push(row); } });
  const helperResults = await addMappingsBatch({ guildId, botUserId: config.clientId, rows: helperRows }, discord);
  const results = rows.map((row, i) => {
    if (row.error) return { index: i, ok: false, error: row.error };
    const hr = helperResults[validIdx.get(i)];
    if (!hr || !hr.ok) return { index: i, ok: false, error: hr?.error || 'Failed.' };
    return { index: i, ok: true, messageId: row.messageId, channelId: row.channelId, channelName: row.channelName, roleName: row.roleName, roleId: row.roleId, emoji: row.emoji };
  });
  for (const r of results) {
    if (r.ok) await staffUtils.audit(req.session.user.id, 'reaction-role.add', r.messageId, `guild=${guildId} channel=${r.channelId} emoji=${r.emoji} role=${r.roleId}`).catch(() => {});
  }
  // 1.15.39: failed saves are recorded in the error log (Staff Errors
  // page) — the live "could not be saved" failures previously left no row
  // there at all. Validation failures are not logged (they are user input,
  // not server errors).
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (!r.ok && /could not be saved/.test(r.error || '')) {
      const row = rows[i];
      await errorLogger.log({ level: 'error', guildId, commandName: 'reactionroles-add', message: `Dashboard reaction-role add failed: ${r.error}`, context: { guildId, channelId: row?.channelId, messageId: row?.messageId, emoji: row?.emoji, roleId: row?.roleId } }).catch(() => {});
    }
  }
  const saved = results.filter((r) => r.ok).length;
  res.json({ ok: true, results, saved, failed: results.length - saved });
});

// NOTE (2.2.28): the /reaction-roles/embed routes below MUST stay above
// the /reaction-roles/:mappingId routes — Express matches in order, and
// PATCH .../embed was captured as mappingId="embed", failing every
// reaction-role embed save with "Unknown mapping."
// Read a reaction-role message's live embed for editing (2.2.1).
// Reaction-role messages were posted by /reactionroles-setup, so they are
// NOT in the built-embeds table — the embed is read live from Discord
// instead of from stored data. Returns { hasEmbed: false } for a
// plain-text message.
app.get('/api/guilds/:id/reaction-roles/embed', requireAuth, requireGuildAccess, async (req, res) => {
  const { channelId, messageId } = req.query || {};
  if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Pick a text channel.' });
  if (!messageId || !/^\d{17,20}$/.test(String(messageId))) return res.status(400).json({ error: 'Enter a message ID (17–20 digits).' });
  const { getReactionRoleEmbed } = require('./utils/reactionRoles');
  try {
    const result = await getReactionRoleEmbed({ channelId, messageId, botUserId: config.clientId }, reactionRolesDiscord());
    res.json({ ok: true, ...result });
  } catch (e) {
    return res.status(e.status || 400).json({ error: e.message });
  }
});

// Edit a reaction-role message's embed in place (2.2.1): title, description
// and color, the same three fields as the Built embeds editor. Only the
// embed is replaced — the message's buttons (components) are never
// touched, so the panel keeps working as a reaction-role message.
app.patch('/api/guilds/:id/reaction-roles/embed', requireAuth, requireGuildAccess, async (req, res) => {
  const guildId = req.params.id;
  const { channelId, messageId, title, description, color } = req.body || {};
  if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Pick a text channel.' });
  if (!messageId || !/^\d{17,20}$/.test(String(messageId))) return res.status(400).json({ error: 'Enter a message ID (17–20 digits).' });
  const { updateReactionRoleEmbed } = require('./utils/reactionRoles');
  try {
    await updateReactionRoleEmbed({ channelId, messageId, title, description, color, botUserId: config.clientId }, reactionRolesDiscord());
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    const detail = e.response?.data?.message || e.message || 'unknown error';
    return res.status(502).json({ error: `Discord refused the embed update (${detail}).` });
  }
  await staffUtils.audit(req.session.user.id, 'reaction-role.embed-edit', messageId, `guild=${guildId} channel=${channelId}`).catch(() => {});
  res.json({ ok: true, messageId, channelId });
});

// Remove one reaction-role mapping (1.15.33). Deletes the row, then refreshes
// that message's buttons via REST using the same buildRows() path, so the
// removed button disappears from the message. If the message itself is
// already gone from Discord, the mapping is still deleted and the removal
// reports success.
app.delete('/api/guilds/:id/reaction-roles/:mappingId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const mappingId = req.params.mappingId;
  if (!/^\d+$/.test(String(mappingId))) return res.status(400).json({ error: 'Unknown mapping.' });
  const found = await db.query('SELECT * FROM reaction_roles WHERE id = ? AND guild_id = ?', [mappingId, guildId]);
  const mapping = found?.[0];
  if (!mapping) return res.status(404).json({ error: 'That mapping no longer exists.' });
  const { removeMapping } = require('./utils/reactionRoles');
  const result = await removeMapping({ guildId, channelId: mapping.channel_id, messageId: mapping.message_id, emoji: mapping.emoji }, reactionRolesDiscord());
  await staffUtils.audit(req.session.user.id, 'reaction-role.remove', mapping.message_id, `guild=${guildId} mapping=${mappingId} emoji=${mapping.emoji} role=${mapping.role_id}`).catch(() => {});
  res.json({ ok: true, messageId: mapping.message_id, messageGone: result.messageGone, warning: result.warning });
});

// Edit one reaction-role mapping in place (2.2.1): change its channel,
// message, emoji and/or role without deleting and re-adding it. Same
// gating and validation as the add route; the mapping being edited never
// counts against itself in the duplicate check. On save the buttons on
// BOTH affected messages are refreshed — the old message (when the
// channel/message changed) and the new one. A message already gone from
// Discord still counts as moved and is reported as a warning.
app.patch('/api/guilds/:id/reaction-roles/:mappingId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const mappingId = req.params.mappingId;
  if (!/^\d+$/.test(String(mappingId))) return res.status(400).json({ error: 'Unknown mapping.' });
  const body = req.body || {};
  const { channelId, messageId, roleId, emojiCustom, emojiUnicode, exclusive } = body;
  if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Pick a text channel.' });
  if (!messageId || !/^\d{17,20}$/.test(String(messageId))) return res.status(400).json({ error: 'Enter a message ID (17–20 digits).' });
  if (!roleId || !/^\d{17,20}$/.test(String(roleId))) return res.status(400).json({ error: 'Pick a role.' });
  const { resolveEmojiInput, updateMapping } = require('./utils/reactionRoles');
  let emoji;
  try {
    emoji = resolveEmojiInput(emojiCustom, emojiUnicode);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const { channels, roles } = await guildChannelsRoles(guildId).catch(() => ({ channels: [], roles: [] }));
  const channel = channels.find((c) => c.id === channelId && c.type === 0);
  if (!channel) return res.status(400).json({ error: 'That channel does not exist in this server (or is not a text channel).' });
  const role = roles.find((r) => r.id === roleId);
  if (!role) return res.status(400).json({ error: 'That role does not exist in this server.' });
  if (role.id === guildId) return res.status(400).json({ error: 'The @everyone role cannot be a reaction role.' });
  try {
    const result = await updateMapping({ guildId, mappingId, channelId, messageId, emoji, roleId, exclusive: !!exclusive, botUserId: config.clientId }, reactionRolesDiscord());
    await staffUtils.audit(req.session.user.id, 'reaction-role.edit', messageId, `guild=${guildId} mapping=${mappingId} channel=${channelId} emoji=${emoji} role=${roleId}`).catch(() => {});
    res.json({ ok: true, ...result });
  } catch (e) {
    return res.status(e.status || 400).json({ error: e.message });
  }
});

// Remove several reaction-role mappings at once (1.15.33). Accepts
// { ids: [...] }; deletes every listed mapping, refreshes each affected
// message's buttons once (grouped by message, same buildRows() path), and
// returns per-id results: { id, ok: true, ... } or { id, ok: false, error:
// 'not-found' }. A mapping whose message is already gone from Discord is
// still deleted and reported removed.
app.post('/api/guilds/:id/reaction-roles/bulk-delete', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))].filter((id) => /^\d+$/.test(id));
  if (!ids.length) return res.status(400).json({ error: 'Pick at least one mapping to remove.' });
  if (ids.length > 100) return res.status(400).json({ error: 'Remove at most 100 mappings at once.' });
  const placeholders = ids.map(() => '?').join(',');
  const found = await db.query(`SELECT * FROM reaction_roles WHERE guild_id = ? AND id IN (${placeholders})`, [guildId, ...ids]);
  const rowsById = new Map((found || []).map((row) => [String(row.id), row]));
  const helperRows = ids.filter((id) => rowsById.has(id)).map((id) => rowsById.get(id));
  const { removeMappingsBatch } = require('./utils/reactionRoles');
  const helperResults = await removeMappingsBatch({ guildId, rows: helperRows }, reactionRolesDiscord());
  const resultById = new Map();
  helperRows.forEach((row, i) => resultById.set(String(row.id), helperResults[i]));
  const results = ids.map((id) => {
    if (!rowsById.has(id)) return { id, ok: false, error: 'not-found' };
    const hr = resultById.get(id) || {};
    return { id, ok: true, messageId: rowsById.get(id).message_id, messageGone: !!hr.messageGone, warning: hr.warning };
  });
  for (const r of results) {
    if (r.ok) await staffUtils.audit(req.session.user.id, 'reaction-role.remove', r.messageId, `guild=${guildId} mapping=${r.id}`).catch(() => {});
  }
  const removed = results.filter((r) => r.ok).length;
  res.json({ ok: true, results, removed, notFound: results.length - removed });
});

// Re-apply a message's reaction-role buttons from the current DB mappings
// (1.15.36). Same buildRows() path as add/remove, so the buttons come back
// in the new emoji + role-name style. Works even when nothing changed — it
// just re-patches. A message that no longer exists in Discord is reported
// clearly (404) instead of failing silently; the mappings stay saved.
app.post('/api/guilds/:id/reaction-roles/refresh', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const { channelId, messageId } = req.body || {};
  if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Pick a text channel.' });
  if (!messageId || !/^\d{17,20}$/.test(String(messageId))) return res.status(400).json({ error: 'Enter a message ID (17–20 digits).' });
  const mappings = await db.query('SELECT id FROM reaction_roles WHERE guild_id = ? AND channel_id = ? AND message_id = ?', [guildId, channelId, messageId]);
  if (!mappings?.length) return res.status(404).json({ error: 'No reaction-role mappings for that message in this server.' });
  const { refreshMessageButtons } = require('./utils/reactionRoles');
  try {
    await refreshMessageButtons(channelId, messageId, reactionRolesDiscord(), guildId);
  } catch (err) {
    const status = err.response?.status;
    const code = err.response?.data?.code;
    if (status === 404 || code === 10008) return res.status(404).json({ error: 'That message no longer exists in Discord — the mappings are still saved.' });
    const detail = err.response?.data?.message || err.message || 'unknown error';
    return res.status(502).json({ error: `Discord refused the button update (${detail}).` });
  }
  await staffUtils.audit(req.session.user.id, 'reaction-role.refresh', messageId, `guild=${guildId} channel=${channelId} count=${mappings.length}`).catch(() => {});
  res.json({ ok: true, count: mappings.length, messageId });
});

// --- Temp VC hubs API (1.16.17) ----------------------------------------------
// POST /api/guilds/:id/tempvc-hubs { categoryId, name }: create the hub
// voice channel in Discord (REST, same call serverBackup.js uses for
// channel restores) and register it in tempvc_hubs. DELETE removes a hub
// and deletes the Discord channel if the bot created it. Same gating as
// the rest of the settings page (requireAuth + requireGuildAccess =
// guild member with Manage Server). The bot reads hubs from the DB on
// every voice join, so no bot restart is needed. A failed save deletes
// the just-created channel again instead of leaving an orphan that
// spawns nothing; a hub whose channel is already gone from Discord is
// still unregistered.
app.post('/api/guilds/:id/tempvc-hubs', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const body = req.body || {};
  const categoryId = String(body.categoryId || '');
  const name = String(body.name || '').trim();
  if (!/^\d{17,20}$/.test(categoryId)) return res.status(400).json({ error: 'Pick a category.' });
  if (!name || name.length > 100) return res.status(400).json({ error: 'Give the hub channel a name (1–100 characters).' });
  const { channels } = await guildChannelsRoles(guildId).catch(() => ({ channels: [], roles: [] }));
  const category = channels.find((c) => c.id === categoryId && c.type === 4);
  if (!category) return res.status(400).json({ error: 'That category does not exist in this server.' });
  const { listHubs, migrateLegacyHub, registerHub, MAX_HUBS } = require('./utils/tempvc');
  const settings = await getGuildSettings(guildId);
  await migrateLegacyHub(guildId, settings);
  const hubs = await listHubs(guildId);
  if (hubs.length >= MAX_HUBS) return res.status(400).json({ error: `This server already has the maximum of ${MAX_HUBS} temp VC hubs.` });
  let created;
  try {
    created = await discordApi.post(`/guilds/${guildId}/channels`, { name, type: 2, parent_id: categoryId }, { headers: botHeaders() });
  } catch (e) {
    const detail = e.response?.data?.message || e.message;
    if (e.response?.status === 403) return res.status(403).json({ error: 'Discord refused: the bot needs the Manage Channels permission in this server.' });
    return res.status(400).json({ error: `Discord refused the channel create: ${detail}` });
  }
  const channelId = created?.data?.id;
  if (!channelId) return res.status(500).json({ error: 'Discord did not return a channel id.' });
  const { error } = await registerHub(guildId, channelId, categoryId, 1);
  if (error) {
    await discordApi.delete(`/channels/${channelId}`, { headers: botHeaders() }).catch(() => {});
    return res.status(500).json({ error: `Could not save the hub: ${error.sqlMessage || error.message}` });
  }
  await staffUtils.audit(req.session.user.id, 'tempvc-hub.add', channelId, `guild=${guildId} category=${categoryId} name=${name}`).catch(() => {});
  res.json({ ok: true, channelId, channelName: name, categoryId, categoryName: category.name });
});

app.delete('/api/guilds/:id/tempvc-hubs/:channelId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const channelId = req.params.channelId;
  if (!/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Unknown hub.' });
  const { getHub, unregisterHub, migrateLegacyHub, clearLegacySettingsIfMatches } = require('./utils/tempvc');
  const settings = await getGuildSettings(guildId);
  await migrateLegacyHub(guildId, settings);
  const hub = await getHub(guildId, channelId);
  if (!hub) return res.status(404).json({ error: 'That hub no longer exists.' });
  await unregisterHub(guildId, channelId);
  await clearLegacySettingsIfMatches(guildId, hub, settings);
  let channelDeleted = false;
  if (hub.created_by_bot) {
    await discordApi.delete(`/channels/${channelId}`, { headers: botHeaders() }).catch(() => {});
    channelDeleted = true;
  }
  await staffUtils.audit(req.session.user.id, 'tempvc-hub.remove', channelId, `guild=${guildId} created_by_bot=${hub.created_by_bot}`).catch(() => {});
  res.json({ ok: true, channelId, channelDeleted });
});

// PATCH /api/guilds/:id/tempvc-hubs/:channelId { template, categoryId,
// createChannelId }: set (or clear, with null/empty) a hub's temp channel
// name template (2.1.7), and/or change the hub's category or hub channel
// (2.1.7 edit). Template validation matches /tempvc setup template.
// Same gating as the other tempvc-hub routes.
app.patch('/api/guilds/:id/tempvc-hubs/:channelId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const channelId = req.params.channelId;
  if (!/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Unknown hub.' });
  const { getHub, listHubs, migrateLegacyHub, setHubTemplate, updateHub, validateNameTemplate } = require('./utils/tempvc');
  const settings = await getGuildSettings(guildId);
  await migrateLegacyHub(guildId, settings);
  const hub = await getHub(guildId, channelId);
  if (!hub) return res.status(404).json({ error: 'That hub no longer exists.' });
  const body = req.body || {};
  const { channels } = await guildChannelsRoles(guildId).catch(() => ({ channels: [], roles: [] }));

  // Template: present means set or clear (null/empty clears it).
  let template = hub.name_template ?? null;
  let templateChanged = false;
  if (Object.prototype.hasOwnProperty.call(body, 'template')) {
    const raw = body.template == null ? null : String(body.template);
    if (raw == null || raw.trim() === '') template = null;
    else {
      const check = validateNameTemplate(raw);
      if (!check.ok) return res.status(400).json({ error: check.error });
      template = check.value;
    }
    templateChanged = true;
  }

  // Hub channel: repoint the hub at another voice channel. It must exist,
  // be a voice channel, and not already be a hub in this server.
  let newChannelId = channelId;
  let channelChanged = false;
  if (body.createChannelId != null && String(body.createChannelId) !== String(channelId)) {
    const ch = channels.find((c) => c.id === String(body.createChannelId) && c.type === 2);
    if (!ch) return res.status(400).json({ error: 'Pick a voice channel for the hub.' });
    const hubs = await listHubs(guildId);
    if (hubs.some((h) => h.create_channel_id === String(body.createChannelId))) return res.status(400).json({ error: 'That channel is already a temp VC hub.' });
    newChannelId = String(body.createChannelId);
    channelChanged = true;
  }

  // Category: move the hub channel into it in Discord first, so a failed
  // move leaves nothing changed. Skipped when the hub channel itself is
  // changing — the old channel is going away, and the new one already
  // sits in its own category.
  let categoryId = hub.category_id;
  let categoryChanged = false;
  if (body.categoryId != null && String(body.categoryId) !== String(hub.category_id)) {
    const category = channels.find((c) => c.id === String(body.categoryId) && c.type === 4);
    if (!category) return res.status(400).json({ error: 'That category does not exist in this server.' });
    if (!channelChanged) {
      try {
        await discordApi.patch(`/channels/${channelId}`, { parent_id: String(body.categoryId) }, { headers: botHeaders() });
      } catch (e) {
        if (e.response?.status === 403) return res.status(403).json({ error: 'Discord refused: the bot needs the Manage Channels permission in this server.' });
        return res.status(400).json({ error: `Discord refused the channel move: ${e.response?.data?.message || e.message}` });
      }
    }
    categoryId = String(body.categoryId);
    categoryChanged = true;
  }

  if (!templateChanged && !categoryChanged && !channelChanged) return res.json({ ok: true, channelId, template: hub.name_template || null, categoryId: hub.category_id, createChannelId: channelId });
  if (templateChanged) {
    const { error } = await setHubTemplate(guildId, channelId, template);
    if (error) return res.status(500).json({ error: `Could not save the template: ${error.sqlMessage || error.message}` });
  }
  if (categoryChanged || channelChanged) {
    const { error } = await updateHub(guildId, channelId, { category_id: categoryId, create_channel_id: newChannelId });
    if (error) return res.status(500).json({ error: `Could not save the hub: ${error.sqlMessage || error.message}` });
  }
  // If the hub moved to a new channel and the bot created the old one,
  // delete the old channel like the remove flow does.
  if (channelChanged && hub.created_by_bot) {
    await discordApi.delete(`/channels/${channelId}`, { headers: botHeaders() }).catch(() => {});
  }
  await staffUtils.audit(req.session.user.id, 'tempvc-hub.edit', newChannelId, `guild=${guildId} from=${channelId} template=${templateChanged ? (template || 'default') : 'unchanged'} category=${categoryChanged ? categoryId : 'unchanged'}`).catch(() => {});
  res.json({ ok: true, channelId: newChannelId, template, categoryId, createChannelId: newChannelId });
});

// POST /api/guilds/:id/birthdays { userId, month, day, year }: add (or
// update) a birthday for any member of the server (2.1.9). DELETE removes
// one. Same gating as the rest of the settings page (requireAuth +
// requireGuildAccess = guild member with Manage Server). The user must be
// a member of this server, checked via Discord REST. Same upsert as
// /birthday set, including announced_last_year = NULL so a re-added
// birthday announces again.
app.post('/api/guilds/:id/birthdays', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const body = req.body || {};
  const userId = String(body.userId || '').trim();
  const month = Number(body.month);
  const day = Number(body.day);
  const year = body.year == null || body.year === '' ? null : Number(body.year);
  if (!/^\d{17,20}$/.test(userId)) return res.status(400).json({ error: 'Give a Discord user ID (17–20 digits).' });
  const { isValidBirthday } = require('./utils/birthdays');
  if (!isValidBirthday(month, day, year)) return res.status(400).json({ error: 'That is not a valid date.' });
  try {
    await discordApi.get(`/guilds/${guildId}/members/${userId}`, { headers: botHeaders() });
  } catch (e) {
    if (e.response?.status === 404) return res.status(400).json({ error: 'That user is not a member of this server.' });
    return res.status(400).json({ error: `Could not check membership: ${e.response?.data?.message || e.message}` });
  }
  const { error } = await db.queryDetailed(
    'INSERT INTO birthdays (guild_id, user_id, month, day, year, announced_last_year) VALUES (?, ?, ?, ?, ?, NULL) ON DUPLICATE KEY UPDATE month = VALUES(month), day = VALUES(day), year = VALUES(year), announced_last_year = NULL',
    [guildId, userId, month, day, year],
  );
  if (error) return res.status(500).json({ error: `Could not save the birthday: ${error.sqlMessage || error.message}` });
  await staffUtils.audit(req.session.user.id, 'birthday.add', userId, `guild=${guildId} month=${month} day=${day} year=${year ?? ''}`).catch(() => {});
  res.json({ ok: true, userId, month, day, year });
});

app.delete('/api/guilds/:id/birthdays/:userId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const guildId = req.params.id;
  const userId = req.params.userId;
  if (!/^\d{17,20}$/.test(String(userId))) return res.status(400).json({ error: 'Unknown member.' });
  const result = await db.queryDetailed('DELETE FROM birthdays WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  if (result.error) return res.status(500).json({ error: `Could not remove the birthday: ${result.error.sqlMessage || result.error.message}` });
  if (!result.rows?.affectedRows) return res.status(404).json({ error: 'That member has no birthday saved in this server.' });
  await staffUtils.audit(req.session.user.id, 'birthday.remove', userId, `guild=${guildId}`).catch(() => {});
  res.json({ ok: true, userId });
});

// --- Color roles API (1.4.4) ---------------------------------------------------
app.post('/api/guilds/:id/colorroles', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { roleId } = req.body || {};
  const { roles } = await guildChannelsRoles(req.params.id).catch(() => ({ roles: [] }));
  const role = roles.find((r) => r.id === roleId);
  if (!role) return res.status(400).json({ error: 'Role does not exist in this server.' });
  if (!role.color) return res.status(400).json({ error: 'That role has the default (no) color — give it a color first.' });
  const { addColorRole } = require('./utils/colorRoles');
  await addColorRole(req.params.id, role.id, `#${role.color.toString(16).padStart(6, '0')}`, role.name);
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/colorroles/:roleId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { removeColorRole } = require('./utils/colorRoles');
  await removeColorRole(req.params.id, req.params.roleId);
  res.json({ ok: true });
});

// --- 1.10.x APIs: playlists, daily trivia, milestones, translate, role menus ---
app.delete('/api/guilds/:id/playlists/:playlistId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM music_playlists WHERE id = ? AND guild_id = ?', [req.params.playlistId, req.params.id]);
  if (!rows?.length) return res.status(404).json({ error: 'Playlist not found.' });
  await db.query('DELETE FROM music_playlists WHERE id = ?', [req.params.playlistId]);
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/rolemenus/:menuId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { deleteMenu, getMenu } = require('./utils/roleMenus');
  const menu = await getMenu(req.params.id, Number(req.params.menuId));
  if (!menu) return res.status(404).json({ error: 'Role menu not found.' });
  await deleteMenu(req.params.id, Number(req.params.menuId));
  res.json({ ok: true });
});

app.post('/api/guilds/:id/trivia-settings', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const body = req.body || {};
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [] }));
  const channelId = body.channelId === '' ? '' : (channels.some((c) => c.id === body.channelId && c.type === 0) ? body.channelId : null);
  if (channelId === null) return res.status(400).json({ error: 'That channel does not exist in this server.' });
  const hour = parseInt(body.hour, 10);
  if (Number.isNaN(hour) || hour < 0 || hour > 23) return res.status(400).json({ error: 'Hour must be 0–23 (UTC).' });
  const { saveTriviaSettings } = require('./utils/dailyTrivia');
  await saveTriviaSettings(req.params.id, { channelId, hour, enabled: body.enabled === true || body.enabled === 'true' });
  if (req.is('application/x-www-form-urlencoded')) return res.redirect(`/guilds/${req.params.id}/games?saved=1`);
  res.json({ ok: true });
});

app.post('/api/guilds/:id/milestone-settings', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const body = req.body || {};
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [] }));
  const channelId = body.channelId === '' ? '' : (channels.some((c) => c.id === body.channelId && c.type === 0) ? body.channelId : null);
  if (channelId === null) return res.status(400).json({ error: 'That channel does not exist in this server.' });
  const { saveMilestoneSettings } = require('./utils/milestones');
  await saveMilestoneSettings(req.params.id, { channelId, enabled: body.enabled === true || body.enabled === 'true' });
  if (req.is('application/x-www-form-urlencoded')) return res.redirect(`/guilds/${req.params.id}/general?saved=1`);
  res.json({ ok: true });
});

app.post('/api/guilds/:id/translate-settings', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const body = req.body || {};
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [] }));
  const textChannels = new Set(channels.filter((c) => c.type === 0).map((c) => c.id));
  // H-17: translate_settings.channels_json is a multi-channel list, but
  // the old route replaced the whole list with whatever one picker held —
  // merely toggling auto-translate wiped every watched channel. The form
  // is now a multi-select (settings.ejs, sent via getAll), and the route
  // only replaces the list when an explicit list is supplied: 'channels'
  // (array, or a single id), or the legacy 'channelId'. When neither is
  // present the stored list is preserved (saveTranslateSettings keeps it
  // when patch.channels is undefined). An explicit empty list clears it.
  // The '' entries come from the form's hidden empty marker — drop them
  // before validating; unknown ids are dropped and reported as warnings.
  let channelsPatch;
  let invalidChannels = [];
  if ('channels' in body) {
    const list = Array.isArray(body.channels) ? body.channels : (body.channels ? [body.channels] : []);
    const supplied = list.map((id) => String(id)).filter((id) => id !== '');
    invalidChannels = supplied.filter((id) => !textChannels.has(id));
    channelsPatch = supplied.filter((id) => textChannels.has(id));
  } else if ('channelId' in body) {
    const id = String(body.channelId || '');
    if (id === '') channelsPatch = [];
    else if (textChannels.has(id)) channelsPatch = [id];
    else { channelsPatch = []; invalidChannels = [id]; }
  }
  const targetLang = (body.targetLang || 'en').toLowerCase();
  const { SUPPORTED, saveTranslateSettings } = require('./utils/translate');
  if (!SUPPORTED[targetLang]) return res.status(400).json({ error: 'Unsupported target language.' });
  const patch = { enabled: body.enabled === true || body.enabled === 'true', targetLang };
  if (channelsPatch !== undefined) patch.channels = channelsPatch;
  const savedOk = await saveTranslateSettings(req.params.id, patch);
  if (!savedOk) return res.status(503).json({ error: 'Translate settings could not be saved — MySQL is not connected or the write failed.' });
  if (req.is('application/x-www-form-urlencoded')) return res.redirect(`/guilds/${req.params.id}/general?saved=1`);
  res.json({ ok: true, ...(invalidChannels.length ? { warnings: [`Unknown channel(s) ignored: ${invalidChannels.join(', ')}`] } : {}) });
});

// --- Stream clip toggle API (1.4.5) --------------------------------------------
app.post('/api/guilds/:id/streamers/:streamerId/clip', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const enabled = req.body?.enabled === true || req.body?.enabled === 'true';
  const rows = await db.query('SELECT * FROM streamers WHERE id = ? AND guild_id = ?', [req.params.streamerId, req.params.id]);
  if (!rows?.length) return res.status(404).json({ error: 'Streamer not found.' });
  await db.query('UPDATE streamers SET include_clip = ? WHERE id = ?', [enabled ? 1 : 0, req.params.streamerId]);
  res.json({ ok: true, include_clip: enabled });
});

// --- Minecraft widget API (1.4.2) ----------------------------------------------
app.delete('/api/guilds/:id/mcwidgets/:widgetId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await db.query('DELETE FROM mc_widgets WHERE id = ? AND guild_id = ?', [req.params.widgetId, req.params.id]);
  res.json({ ok: true });
});

// --- Modmail API (1.4.6) --------------------------------------------------------
// Close a thread: mark closed in DB, DM the user, delete the channel.
app.post('/api/guilds/:id/modmail/:threadId/close', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query("SELECT * FROM modmail_threads WHERE id = ? AND guild_id = ? AND status = 'open'", [req.params.threadId, req.params.id]);
  const thread = rows?.[0];
  if (!thread) return res.status(404).json({ error: 'Open thread not found.' });
  await db.query("UPDATE modmail_threads SET status = 'closed', closed_at = CURRENT_TIMESTAMP, closed_by = ? WHERE id = ?", [req.session.user.id, thread.id]);
  // DM the user via the bot token.
  try {
    const dm = await discordApi.post('/users/@me/channels', { recipient_id: thread.user_id }, { headers: botHeaders() });
    if (dm?.data?.id) {
      await discordApi.post(`/channels/${dm.data.id}/messages`, { embeds: [{ title: '📬 Modmail closed', description: 'Your modmail thread has been closed by staff. DM the bot again if you need anything else.', color: 0x5865f2 }] }, { headers: botHeaders() });
    }
  } catch {}
  try { await discordApi.delete(`/channels/${thread.channel_id}`, { headers: botHeaders() }); } catch {}
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/modmail-blocks/:userId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await db.query('DELETE FROM modmail_blocks WHERE guild_id = ? AND user_id = ?', [req.params.id, req.params.userId]);
  res.json({ ok: true });
});

// --- Thread archive API (1.6.1) -----------------------------------------------
app.post('/api/guilds/:id/thread-archive', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [] }));
  const { channelId, minutes } = req.body || {};
  if (!channels.some((c) => c.id === channelId)) return res.status(400).json({ error: 'Channel does not exist in this server.' });
  const mins = parseInt(minutes, 10);
  if (Number.isNaN(mins) || mins < 0 || mins > 10080) return res.status(400).json({ error: 'Minutes must be 0–10080.' });
  await db.query(
    'INSERT INTO thread_archive_settings (guild_id, channel_id, archive_minutes) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE archive_minutes = VALUES(archive_minutes)',
    [req.params.id, channelId, mins],
  );
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/thread-archive/:channelId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await db.query('DELETE FROM thread_archive_settings WHERE guild_id = ? AND channel_id = ?', [req.params.id, req.params.channelId]);
  res.json({ ok: true });
});

// --- XP shop API (1.6.2) -------------------------------------------------------
app.post('/api/guilds/:id/xpshop', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { roles } = await guildChannelsRoles(req.params.id).catch(() => ({ roles: [] }));
  const role = roles.find((r) => r.id === req.body?.roleId);
  if (!role) return res.status(400).json({ error: 'Role does not exist in this server.' });
  const price = parseInt(req.body?.xpPrice, 10);
  if (Number.isNaN(price) || price < 1 || price > 1000000) return res.status(400).json({ error: 'Price must be 1–1,000,000 XP.' });
  const { addShopItem } = require('./utils/xpShop');
  await addShopItem(req.params.id, role.id, price, req.session.user.id);
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/xpshop/:roleId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { removeShopItem } = require('./utils/xpShop');
  await removeShopItem(req.params.id, req.params.roleId);
  res.json({ ok: true });
});

// --- Confessions review API (1.6.4) --------------------------------------------
app.post('/api/guilds/:id/confessions/:confessionId/review', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { decision } = req.body || {};
  if (!['approved', 'denied'].includes(decision)) return res.status(400).json({ error: 'decision must be approved or denied.' });
  const rows = await db.query('SELECT * FROM confessions WHERE id = ? AND guild_id = ? AND status = \'pending\'', [req.params.confessionId, req.params.id]);
  const confession = rows?.[0];
  if (!confession) return res.status(404).json({ error: 'Pending confession not found.' });
  await db.query('UPDATE confessions SET status = ?, reviewed_by = ? WHERE id = ?', [decision, req.session.user.id, confession.id]);
  if (decision === 'approved') {
    // Post via REST (dashboard has no live client).
    const { getGuildSettings } = require('./utils/guildSettings');
    const settings = await getGuildSettings(req.params.id);
    if (settings.confessionsChannelId) {
      const embed = { title: `🤫 Anonymous Confession #${confession.id}`, description: confession.content, color: 0x9b59b6, footer: { text: 'Posted anonymously' }, timestamp: new Date(confession.created_at).toISOString() };
      await discordApi.post(`/channels/${settings.confessionsChannelId}/messages`, { embeds: [embed] }, { headers: botHeaders() }).catch(() => {});
    }
  }
  res.json({ ok: true, decision });
});

// --- Media auto-threads API (1.5.1) --------------------------------------------
app.post('/api/guilds/:id/media', requireAuth, requireGuildAccess, async (req, res) => {
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [] }));
  const channelId = req.body?.channelId;
  if (!channels.some((c) => c.id === channelId && c.type === 0)) return res.status(400).json({ error: 'Channel does not exist in this server.' });
  const settings = await getGuildSettings(req.params.id);
  const list = settings.mediaChannels || [];
  if (!list.includes(channelId)) await setGuildSettings(req.params.id, { mediaChannels: [...list, channelId] });
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/media/:channelId', requireAuth, requireGuildAccess, async (req, res) => {
  const settings = await getGuildSettings(req.params.id);
  await setGuildSettings(req.params.id, { mediaChannels: (settings.mediaChannels || []).filter((id) => id !== req.params.channelId) });
  res.json({ ok: true });
});

// --- Temp role early removal API (1.5.2) -----------------------------------------
app.post('/api/guilds/:id/temproles/:tempId/remove', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM temp_roles WHERE id = ? AND guild_id = ? AND removed = 0', [req.params.tempId, req.params.id]);
  if (!rows?.length) return res.status(404).json({ error: 'Active temp role not found.' });
  const row = rows[0];
  // Remove the role via REST, then mark removed.
  await discordApi.delete(`/guilds/${req.params.id}/members/${row.user_id}/roles/${row.role_id}`, { headers: botHeaders() }).catch(() => {});
  await db.query('UPDATE temp_roles SET removed = 1 WHERE id = ?', [row.id]);
  res.json({ ok: true });
});

// --- Server backups API (1.5.4, staff) -------------------------------------------
// List is rendered on /staff/backups (serverBackups in data). Create snapshots
// via REST; restore via REST with role/channel mapping by name.
app.post('/api/staff/serverbackups', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { guildId, name } = req.body || {};
  if (!guildId) return res.status(400).json({ error: 'guildId required.' });
  const { snapshotData } = require('./utils/serverBackup');
  try {
    const [guildRes, rolesRes, channelsRes] = await Promise.all([
      discordApi.get(`/guilds/${guildId}`, { headers: botHeaders() }),
      discordApi.get(`/guilds/${guildId}/roles`, { headers: botHeaders() }),
      discordApi.get(`/guilds/${guildId}/channels`, { headers: botHeaders() }),
    ]);
    const roles = (rolesRes.data || []).filter((r) => r.id !== guildId)
      .sort((a, b) => (a.position || 0) - (b.position || 0))
      // 2.0.0 (M-12): store the role id — restore maps channel overwrites
      // back to roles by id, and the lookup could never hit without it.
      .map((r) => ({ id: r.id, name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: String(r.permissions), position: r.position }));
    const channels = (channelsRes.data || [])
      .sort((a, b) => (a.position || 0) - (b.position || 0))
      .map((c) => ({
        name: c.name, type: c.type, topic: c.topic || null, position: c.position,
        parent: (channelsRes.data || []).find((p) => p.id === c.parent_id)?.name || null,
        permissionOverwrites: (c.permission_overwrites || []).map((o) => ({ id: o.id, type: o.type, allow: String(o.allow), deny: String(o.deny) })),
      }));
    const settings = await getGuildSettings(guildId);
    const result = await snapshotData(guildId, guildRes.data?.name || guildId, req.session.user, name || 'backup', roles, channels, settings);
    await staffUtils.audit(actorId(req), 'serverbackup.create', String(result.id || ''), `${result.roles} roles, ${result.channels} channels`);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(502).json({ error: `Snapshot failed: ${err.message}` });
  }
});

// M-19: a replace-mode restore deletes roles/channels not in the backup
// — destructive and global, so owner-only. Plain restores stay behind
// requireStaffWrite but gain a per-guild check in the handler below.
async function requireOwnerForReplaceRestore(req, res, next) {
  const replace = req.body?.replace === true || req.body?.replace === 'true';
  if (replace) return requireOwner(req, res, next);
  return next();
}
app.post('/api/staff/serverbackups/:backupId/restore', requireStaffWrite, requireOwnerForReplaceRestore, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM server_backups WHERE id = ?', [req.params.backupId]);
  const backup = rows?.[0];
  if (!backup) return res.status(404).json({ error: 'Backup not found.' });
  const { restoreBackupViaApi } = require('./utils/serverBackup');
  const replace = req.body?.replace === true || req.body?.replace === 'true';
  // M-19: the route used to look the backup up by id only, so any staff
  // member could restore a backup into ANY guild the bot is in. A Discord
  // login (other than the owner, who bypasses guild checks everywhere)
  // must have Manage Guild in the backup's guild, and the bot must be a
  // member there. Local accounts have no Discord guild membership to
  // check, so the staff role itself remains the trust basis for them.
  if (req.session.user && !staffUtils.isOwner(req.session.user.id)) {
    const guilds = await userGuilds(req).catch(() => []);
    const guild = (guilds || []).find((g) => g.id === backup.guild_id);
    if (!guild || !canManage(guild) || !(await botInGuild(backup.guild_id))) {
      return res.status(403).json({ error: 'You do not have Manage Guild permission for the server this backup belongs to.' });
    }
  }
  const api = {
    get: (url) => discordApi.get(url, { headers: botHeaders() }),
    post: (url, data) => discordApi.post(url, data, { headers: botHeaders() }),
    patch: (url, data) => discordApi.patch(url, data, { headers: botHeaders() }),
    del: (url) => discordApi.delete(url, { headers: botHeaders() }),
  };
  try {
    const summary = await restoreBackupViaApi(backup.guild_id, backup, { replace, api });
    await staffUtils.audit(actorId(req), 'serverbackup.restore', String(backup.id), `${summary.rolesCreated} roles created, ${summary.channelsCreated} channels created${replace ? ', replace mode' : ''}`);
    res.json({ ok: true, summary });
  } catch (err) {
    res.status(502).json({ error: `Restore failed: ${err.message}` });
  }
});

app.delete('/api/staff/serverbackups/:backupId', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM server_backups WHERE id = ?', [req.params.backupId]);
  if (!rows?.length) return res.status(404).json({ error: 'Backup not found.' });
  try { require('fs').unlinkSync(rows[0].file_path); } catch {}
  await db.query('DELETE FROM server_backups WHERE id = ?', [req.params.backupId]);
  res.json({ ok: true });
});

// H-19: same gate as the DB backup download above — a server backup
// snapshot holds the guild's roles, channels and settings. Owner-only,
// audited. (Behaviour change for non-owner staff.)
app.get('/staff/serverbackups/download/:backupId', requireOwner, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const rows = await db.query('SELECT * FROM server_backups WHERE id = ?', [req.params.backupId]);
  const backup = rows?.[0];
  if (!backup || !require('fs').existsSync(backup.file_path)) return res.status(404).send('Backup not found.');
  await staffUtils.audit(actorId(req), 'serverbackup.download', String(backup.id), `guild=${backup.guild_id}`).catch(() => {});
  res.download(backup.file_path, require('path').basename(backup.file_path));
});

// --- XP boost API (1.3.3) -----------------------------------------------------
app.post('/api/guilds/:id/xpboost', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { startBoost, stopBoost } = require('./utils/leveling');
  const body = req.body || {};
  if (body.action === 'stop') {
    const stopped = await stopBoost(req.params.id);
    return res.json({ ok: true, stopped });
  }
  const multiplier = parseFloat(body.multiplier);
  const durationMs = parseInt(body.durationMs, 10);
  if (![2, 3].includes(multiplier) || !durationMs || durationMs < 60_000 || durationMs > 7 * 86_400_000) {
    return res.status(400).json({ error: 'Multiplier must be 2 or 3, duration between 1 minute and 7 days.' });
  }
  const boost = await startBoost(req.params.id, multiplier, durationMs, req.session.user.id);
  if (!boost) return res.status(503).json({ error: 'Could not start the XP boost — the database is unavailable.' });
  return res.json({ ok: true, boost });
});

app.get('/api/guilds/:id/streamers', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  res.json(await db.query('SELECT * FROM streamers WHERE guild_id = ?', [req.params.id]) || []);
});

app.post('/api/guilds/:id/streamers', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { platform, channel, notifyChannelId, pingRoleId, liveChannelId } = req.body || {};
  if (!['youtube', 'twitch', 'kick', 'facebook', 'tiktok'].includes(platform) || !channel) {
    return res.status(400).json({ error: 'Valid platform + channel name required.' });
  }
  const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const channelIds = new Set(channels.map((c) => c.id));
  const roleIds = new Set(roles.map((r) => r.id));
  if (notifyChannelId && !channelIds.has(notifyChannelId)) return res.status(400).json({ error: 'Notify channel does not exist in this server.' });
  if (pingRoleId && !roleIds.has(pingRoleId)) return res.status(400).json({ error: 'Ping role does not exist in this server.' });
  if (liveChannelId && !channelIds.has(liveChannelId)) return res.status(400).json({ error: 'Live channel does not exist in this server.' });
  if (liveChannelId) {
    const clash = await db.query('SELECT channel_id_or_name FROM streamers WHERE guild_id = ? AND live_channel_id = ? AND NOT (platform = ? AND channel_id_or_name = ?)',
      [req.params.id, liveChannelId, platform, channel]);
    if (clash?.length) return res.status(400).json({ error: `That live channel is already used by ${clash[0].channel_id_or_name}. One streamer per live channel.` });
  }
  await db.query(
    'INSERT INTO streamers (guild_id, platform, channel_id_or_name, notify_channel_id, ping_role_id, live_channel_id) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE notify_channel_id = VALUES(notify_channel_id), ping_role_id = VALUES(ping_role_id), live_channel_id = VALUES(live_channel_id)',
    [req.params.id, platform, channel, notifyChannelId || null, pingRoleId || null, liveChannelId || null],
  );
  res.json({ ok: true });
});

// Edit an existing streamer: notify channel / ping role / live channel.
app.patch('/api/guilds/:id/streamers/:streamerId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { notifyChannelId, pingRoleId, liveChannelId } = req.body || {};
  const rows = await db.query('SELECT * FROM streamers WHERE id = ? AND guild_id = ?', [req.params.streamerId, req.params.id]);
  if (!rows?.length) return res.status(404).json({ error: 'Streamer not found.' });
  const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const channelIds = new Set(channels.map((c) => c.id));
  const roleIds = new Set(roles.map((r) => r.id));
  if (notifyChannelId !== undefined && notifyChannelId !== '' && !channelIds.has(notifyChannelId)) return res.status(400).json({ error: 'Notify channel does not exist in this server.' });
  if (pingRoleId !== undefined && pingRoleId !== '' && !roleIds.has(pingRoleId)) return res.status(400).json({ error: 'Ping role does not exist in this server.' });
  if (liveChannelId !== undefined && liveChannelId !== '' && !channelIds.has(liveChannelId)) return res.status(400).json({ error: 'Live channel does not exist in this server.' });
  if (liveChannelId) {
    const clash = await db.query('SELECT channel_id_or_name FROM streamers WHERE guild_id = ? AND live_channel_id = ? AND id != ?',
      [req.params.id, liveChannelId, req.params.streamerId]);
    if (clash?.length) return res.status(400).json({ error: `That live channel is already used by ${clash[0].channel_id_or_name}. One streamer per live channel.` });
  }
  await db.query('UPDATE streamers SET notify_channel_id = ?, ping_role_id = ?, live_channel_id = ? WHERE id = ? AND guild_id = ?',
    [notifyChannelId || null, pingRoleId || null, liveChannelId || null, req.params.streamerId, req.params.id]);
  res.json({ ok: true });
});

// Re-check one streamer now (live-status refresh button).
app.post('/api/guilds/:id/streamers/:streamerId/refresh', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM streamers WHERE id = ? AND guild_id = ?', [req.params.streamerId, req.params.id]);
  if (!rows?.length) return res.status(404).json({ error: 'Streamer not found.' });
  const row = rows[0];
  const { CHECKERS } = require('./utils/streamNotifier');
  const checker = CHECKERS[row.platform];
  if (!checker) return res.json({ live: Boolean(row.is_live), manual: true, note: 'Facebook/TikTok have no live API — use /stream announce.' });
  let status;
  try { status = await checker(row.channel_id_or_name); } catch (e) { return res.status(502).json({ error: `Check failed: ${e.message}` }); }
  if (!status) return res.status(503).json({ error: 'That platform is not configured (missing API key) — see README.' });
  const wasLive = Boolean(row.is_live);
  await db.query('UPDATE streamers SET is_live = ?, last_live_id = ? WHERE id = ?',
    [status.live ? 1 : 0, status.live ? status.id : row.last_live_id, row.id]);
  // Rename the live channel on a transition (same logic as the bot checker).
  if (status.live !== wasLive && row.live_channel_id) {
    try {
      const { getTemplate, renderTemplate } = require('./utils/liveChannelTemplate');
      let name;
      if (status.live) {
        if (!row.live_channel_original_name) {
          const ch = await discordApi.get(`/channels/${row.live_channel_id}`, { headers: botHeaders() });
          await db.query('UPDATE streamers SET live_channel_original_name = ? WHERE id = ?', [ch.data.name, row.id]);
          row.live_channel_original_name = ch.data.name;
        }
        name = renderTemplate(await getTemplate(row.guild_id), { name: row.channel_id_or_name, game: status.game, title: status.title });
      } else {
        name = row.live_channel_original_name;
      }
      if (name) await discordApi.patch(`/channels/${row.live_channel_id}`, { name }, { headers: botHeaders() });
    } catch (e) { console.warn('[dashboard] live channel rename failed:', e.message); }
  }
  res.json({ live: status.live, title: status.title || null, game: status.game || null, viewers: status.viewers ?? null, url: status.url || null });
});

// Preview a streamer's live announcement (1.15.24): returns the exact
// message content + embed JSON the notifier would send, built by the same
// liveEmbed/addClipField code path, with clearly-marked SAMPLE data.
// Preview only — it never posts to Discord or touches the notify channel.
app.get('/api/guilds/:id/streamers/:streamerId/preview', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM streamers WHERE id = ? AND guild_id = ?', [req.params.streamerId, req.params.id]);
  if (!rows?.length) return res.status(404).json({ error: 'Streamer not found.' });
  const row = rows[0];
  const { liveEmbed, addClipField } = require('./utils/streamNotifier');
  const channelUrl = row.platform === 'twitch' ? `https://twitch.tv/${row.channel_id_or_name}`
    : row.platform === 'kick' ? `https://kick.com/${row.channel_id_or_name}`
    : row.platform === 'youtube' ? `https://www.youtube.com/channel/${row.channel_id_or_name}` : null;
  // Sample thumbnail served by this dashboard (trust proxy is on, so the
  // protocol is right behind nginx/Cloudflare). A data: URI is not an
  // option — discord.js only accepts http(s)/attachment image URLs.
  const sampleThumbnail = `${req.protocol}://${req.get('host')}/img/stream-preview-thumbnail.svg`;
  const sample = {
    title: 'Test stream — preview only',
    game: 'Just Chatting',
    viewers: 123,
    url: channelUrl,
    thumbnail: sampleThumbnail,
  };
  const embed = liveEmbed(row.platform, row.channel_id_or_name, sample);
  // Same clip field the live notifier attaches: only Twitch (latest clip)
  // and YouTube (latest video) ever get one — Kick/Facebook/TikTok never do.
  if (row.include_clip !== 0 && (row.platform === 'twitch' || row.platform === 'youtube')) {
    addClipField(embed, { title: 'Sample clip — preview only', url: channelUrl || 'https://example.invalid/', type: row.platform === 'youtube' ? 'latest video' : 'clip' });
  }
  // Ping role rendered as its name, on the notifier's content line.
  let pingName = null;
  if (row.ping_role_id) {
    const { roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
    pingName = roles.find((r) => r.id === row.ping_role_id)?.name || row.ping_role_id;
  }
  const content = `${pingName ? `@${pingName} ` : ''}🔴 **${row.channel_id_or_name}** just went live!`;
  res.json({ ok: true, content, embed: embed.toJSON(), platform: row.platform, streamer: row.channel_id_or_name });
});

app.delete('/api/guilds/:id/streamers/:streamerId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const result = await db.query('DELETE FROM streamers WHERE id = ? AND guild_id = ?', [req.params.streamerId, req.params.id]);
  if (!result) return res.status(503).json({ error: 'Database unavailable.' });
  if (!result.affectedRows) return res.status(404).json({ error: 'Streamer not found.' });
  res.json({ ok: true });
});

// --- Ticket panels (1.11.5) ---------------------------------------------------
// Create a panel (posts the panel message to Discord) or delete one.
app.post('/api/guilds/:id/ticket-panels', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { title, description, channelId, categoryId, staffRoleId, pingRoleIds } = req.body || {};
  if (!title || typeof title !== 'string' || title.length > 256) return res.status(400).json({ error: 'A panel title (max 256 chars) is required.' });
  const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const channelIds = new Set(channels.map((c) => c.id));
  const roleIds = new Set(roles.map((r) => r.id));
  if (!channelId || !channelIds.has(channelId)) return res.status(400).json({ error: 'Pick a text channel for the panel.' });
  if (categoryId && !channels.some((c) => c.id === categoryId && c.type === 4)) return res.status(400).json({ error: 'Category does not exist in this server.' });
  if (staffRoleId && !roleIds.has(staffRoleId)) return res.status(400).json({ error: 'Staff role does not exist in this server.' });
  // 1.16.21: ping roles for this panel — several, all validated against
  // the guild; unknown ids are dropped.
  const pingList = Array.isArray(pingRoleIds) ? pingRoleIds : (pingRoleIds ? [pingRoleIds] : []);
  const cleanPingRoles = [...new Set(pingList.map((r) => String(r)).filter((r) => roleIds.has(r)))];
  const { createPanel, ticketPanelEmbed, ticketPanelRow, resolveTicketButtonLabel } = require('./utils/tickets');
  const panel = await createPanel(req.params.id, { channelId, categoryId: categoryId || null, staffRoleId: staffRoleId || null, title, description: description || null, createdBy: req.session.user.id, pingRoleIds: cleanPingRoles });
  if (!panel) return res.status(503).json({ error: 'Could not create the panel.' });
  try {
    const buttonLabel = resolveTicketButtonLabel(await getGuildSettings(req.params.id));
    const msg = await discordApi.post(`/channels/${channelId}/messages`, {
      embeds: [ticketPanelEmbed(title, description, buttonLabel).toJSON()],
      components: [ticketPanelRow(panel.id, buttonLabel).toJSON()],
    }, { headers: botHeaders() });
    await db.query('UPDATE ticket_panels SET message_id = ? WHERE id = ?', [msg.data.id, panel.id]).catch(() => {});
  } catch (e) { console.warn('[dashboard] ticket panel post failed:', e.message); }
  res.json({ ok: true, id: panel.id });
});

// Repost a panel (1.15.28): deletes the old panel message and posts a fresh
// one in the same channel, built with the current settings (button label,
// description). This is how already-posted panels pick up a renamed button
// label from 1.15.27 — there was no refresh path before.
app.post('/api/guilds/:id/ticket-panels/:panelId/repost', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { getPanel, ticketPanelEmbed, ticketPanelRow, resolveTicketButtonLabel } = require('./utils/tickets');
  const panel = await getPanel(req.params.id, req.params.panelId);
  if (!panel) return res.status(404).json({ error: 'Panel not found.' });
  const label = resolveTicketButtonLabel(await getGuildSettings(req.params.id));
  // Delete the old panel message (best effort — it may already be gone).
  if (panel.message_id) {
    await discordApi.delete(`/channels/${panel.channel_id}/messages/${panel.message_id}`, { headers: botHeaders() }).catch(() => {});
  }
  try {
    const msg = await discordApi.post(`/channels/${panel.channel_id}/messages`, {
      embeds: [ticketPanelEmbed(panel.title, panel.description, label).toJSON()],
      components: [ticketPanelRow(panel.id, label).toJSON()],
    }, { headers: botHeaders() });
    await db.query('UPDATE ticket_panels SET message_id = ? WHERE id = ?', [msg.data.id, panel.id]).catch(() => {});
    await staffUtils.audit(req.session.user.id, 'ticket.repost', String(panel.id), `panel #${panel.id} "${panel.title}" reposted in #${panel.channel_id}, msg=${msg.data.id}`).catch(() => {});
    res.json({ ok: true, id: panel.id, messageId: msg.data.id });
  } catch (e) {
    console.warn('[dashboard] ticket panel repost failed:', e.message);
    return res.status(502).json({ error: 'Could not post the new panel message — check the bot can see and send in that channel.' });
  }
});

app.delete('/api/guilds/:id/ticket-panels/:panelId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { deletePanel } = require('./utils/tickets');
  const panel = await deletePanel(req.params.id, req.params.panelId);
  if (!panel) return res.status(404).json({ error: 'Panel not found.' });
  res.json({ ok: true });
});

// Set a panel's ping roles (1.16.21): several roles, pinged in the new
// ticket channel when a ticket is opened from this panel. Replaces the
// panel's list outright — an empty list clears it (the panel then falls
// back to the global ticket ping roles).
app.post('/api/guilds/:id/ticket-panels/:panelId/ping-roles', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { pingRoleIds } = req.body || {};
  const { roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const roleIds = new Set(roles.map((r) => r.id));
  const list = Array.isArray(pingRoleIds) ? pingRoleIds : (pingRoleIds ? [pingRoleIds] : []);
  const clean = [...new Set(list.map((r) => String(r)).filter((r) => roleIds.has(r)))];
  const { setPanelPingRoles } = require('./utils/tickets');
  const panel = await setPanelPingRoles(req.params.id, req.params.panelId, clean);
  if (!panel) return res.status(404).json({ error: 'Panel not found.' });
  await staffUtils.audit(req.session.user.id, 'ticket.ping-roles', String(panel.id), `panel #${panel.id} "${panel.title}" ping roles: ${clean.join(', ') || 'none'}`).catch(() => {});
  res.json({ ok: true, id: panel.id, pingRoleIds: clean });
});

// --- Invite role rules (1.11.6) ------------------------------------------------
app.post('/api/guilds/:id/invite-roles', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { code, roleId } = req.body || {};
  const clean = String(code || '').trim().replace(/^https?:\/\/(www\.)?discord\.gg\//i, '').replace(/^discord\.gg\//i, '').split(/[/?#]/)[0];
  if (!clean) return res.status(400).json({ error: 'An invite code is required.' });
  const { roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  if (!roles.some((r) => r.id === roleId)) return res.status(400).json({ error: 'Role does not exist in this server.' });
  const invites = await discordApi.get(`/guilds/${req.params.id}/invites`, { headers: botHeaders() }).catch(() => null);
  if (!invites?.data?.some((i) => i.code === clean)) return res.status(400).json({ error: `discord.gg/${clean} is not an active invite in this server.` });
  const { addRule } = require('./utils/inviteRoles');
  await addRule(req.params.id, clean, roleId, req.session.user.id);
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/invite-roles/:code', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { removeRule } = require('./utils/inviteRoles');
  const removed = await removeRule(req.params.id, req.params.code);
  if (!removed) return res.status(404).json({ error: 'Rule not found.' });
  res.json({ ok: true });
});

// --- Countdowns (1.11.3) --------------------------------------------------------
app.post('/api/guilds/:id/countdowns', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { title, when, channelId } = req.body || {};
  if (!title || typeof title !== 'string' || title.length > 256) return res.status(400).json({ error: 'A title (max 256 chars) is required.' });
  const { parseWhen, countdownEmbed, createCountdown } = require('./utils/countdowns');
  const endsAt = parseWhen(when);
  if (!endsAt || endsAt.getTime() <= Date.now()) return res.status(400).json({ error: 'Use a future time like "in 2h30m", "in 3d", or "2026-12-25 18:00".' });
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  if (!channels.some((c) => c.id === channelId && c.type === 0)) return res.status(400).json({ error: 'Pick a text channel for the countdown.' });
  const row = await createCountdown(req.params.id, channelId, title, endsAt, req.session.user.id);
  if (!row) return res.status(503).json({ error: 'Could not create the countdown.' });
  try {
    const msg = await discordApi.post(`/channels/${channelId}/messages`, { embeds: [countdownEmbed(row, endsAt.getTime() - Date.now()).toJSON()] }, { headers: botHeaders() });
    await db.query('UPDATE countdowns SET message_id = ? WHERE id = ?', [msg.data.id, row.id]).catch(() => {});
  } catch (e) { console.warn('[dashboard] countdown post failed:', e.message); }
  res.json({ ok: true, id: row.id });
});

app.delete('/api/guilds/:id/countdowns/:countdownId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { cancelCountdown } = require('./utils/countdowns');
  const row = await cancelCountdown(req.params.id, req.params.countdownId);
  if (!row) return res.status(404).json({ error: 'Countdown not found.' });
  res.json({ ok: true });
});

// --- Emojis (1.11.2) -------------------------------------------------------------
app.post('/api/guilds/:id/emojis', requireAuth, requireGuildAccess, async (req, res) => {
  const { name, imageUrl } = req.body || {};
  if (!/^[a-zA-Z0-9_]{2,32}$/.test(name || '')) return res.status(400).json({ error: 'Emoji names must be 2–32 letters, numbers, or underscores.' });
  if (!imageUrl || typeof imageUrl !== 'string') return res.status(400).json({ error: 'An image URL is required.' });
  try {
    const img = await discordApi.get(imageUrl, { responseType: 'arraybuffer', timeout: 15_000 }).catch(() => null);
    if (!img?.data) return res.status(400).json({ error: 'Could not fetch that image URL.' });
    const buf = Buffer.from(img.data);
    if (buf.length > 256 * 1024) return res.status(400).json({ error: `Image is ${Math.round(buf.length / 1024)}KB — Discord emoji must be under 256KB.` });
    const contentType = img.headers['content-type'] || '';
    if (!/^image\/(png|jpe?g|gif|webp)/.test(contentType)) return res.status(400).json({ error: 'That URL is not an image.' });
    const dataUri = `data:${contentType};base64,${buf.toString('base64')}`;
    const created = await discordApi.post(`/guilds/${req.params.id}/emojis`, { name, image: dataUri }, { headers: botHeaders() });
    if (db.isEnabled()) await db.query('INSERT INTO emoji_logs (guild_id, user_id, action, emoji_name) VALUES (?, ?, ?, ?)', [req.params.id, req.session.user.id, 'add', name]).catch(() => {});
    res.json({ ok: true, id: created.data.id });
  } catch (e) {
    const msg = e.response?.data?.message || e.message;
    res.status(400).json({ error: `Upload failed: ${msg}` });
  }
});

app.delete('/api/guilds/:id/emojis/:emojiId', requireAuth, requireGuildAccess, async (req, res) => {
  try {
    const existing = await discordApi.get(`/guilds/${req.params.id}/emojis`, { headers: botHeaders() }).catch(() => null);
    const emoji = existing?.data?.find((e) => e.id === req.params.emojiId);
    if (!emoji) return res.status(404).json({ error: 'Emoji not found.' });
    await discordApi.delete(`/guilds/${req.params.id}/emojis/${req.params.emojiId}`, { headers: botHeaders() });
    if (db.isEnabled()) await db.query('INSERT INTO emoji_logs (guild_id, user_id, action, emoji_name) VALUES (?, ?, ?, ?)', [req.params.id, req.session.user.id, 'remove', emoji.name]).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: `Delete failed: ${e.response?.data?.message || e.message}` });
  }
});

app.get('/api/guilds/:id/commands', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const globalOff = new Set(((await db.query("SELECT command_name FROM command_toggles WHERE guild_id = '' AND enabled = 0")) || []).map((r) => r.command_name));
  const guildRows = (await db.query('SELECT command_name, enabled FROM command_toggles WHERE guild_id = ?', [req.params.id])) || [];
  const guildMap = Object.fromEntries(guildRows.map((r) => [r.command_name, r.enabled === 1]));
  res.json(COMMAND_CATALOG.map((c) => ({ ...c, enabled: globalOff.has(c.name) ? false : (c.name in guildMap ? guildMap[c.name] : true), globallyDisabled: globalOff.has(c.name) })));
});

app.post('/api/guilds/:id/commands', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { commandName, enabled } = req.body || {};
  if (!COMMAND_CATALOG.some((c) => c.name === commandName)) return res.status(400).json({ error: 'Unknown command.' });
  await setToggle('command_toggles', commandName, req.params.id, Boolean(enabled), req.session.user.id);
  res.json({ ok: true });
});

// --- Applications API (same auth + per-guild checks) ---
app.get('/api/guilds/:id/applications/forms', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM application_forms WHERE guild_id = ? ORDER BY id', [req.params.id]) || [];
  // 2.0.0 (H-01): mysql2 returns the JSON column already parsed.
  res.json(rows.map((f) => { f.questions = parseJsonArray(f.questions); return f; }));
});

app.post('/api/guilds/:id/applications/forms', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { name, description, questions, roleToGrant, reviewChannelId } = req.body || {};
  if (!name || !reviewChannelId) return res.status(400).json({ error: 'Name and review channel are required.' });
  const qs = Array.isArray(questions) ? questions.map((q) => String(q).trim()).filter(Boolean).slice(0, 5) : [];
  if (!qs.length) return res.status(400).json({ error: 'Add at least one question (max 5).' });
  const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  if (!channels.some((c) => c.id === reviewChannelId)) return res.status(400).json({ error: 'Review channel does not exist in this server.' });
  if (roleToGrant && !roles.some((r) => r.id === roleToGrant)) return res.status(400).json({ error: 'Role does not exist in this server.' });
  const result = await db.query(
    'INSERT INTO application_forms (guild_id, name, description, questions, role_to_grant, review_channel_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [req.params.id, name.slice(0, 128), description || null, JSON.stringify(qs), roleToGrant || null, reviewChannelId, req.session.user.id],
  );
  res.json({ ok: true, id: result.insertId });
});

app.patch('/api/guilds/:id/applications/forms/:formId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { isOpen } = req.body || {};
  await db.query('UPDATE application_forms SET is_open = ? WHERE id = ? AND guild_id = ?', [isOpen ? 1 : 0, req.params.formId, req.params.id]);
  res.json({ ok: true });
});

app.get('/api/guilds/:id/applications', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const status = ['pending', 'accepted', 'denied'].includes(req.query.status) ? req.query.status : 'pending';
  const rows = await db.query(
    `SELECT a.*, f.name AS form_name FROM applications a JOIN application_forms f ON f.id = a.form_id WHERE a.guild_id = ? AND a.status = ? ORDER BY a.id DESC LIMIT 50`,
    [req.params.id, status]) || [];
  // 2.0.0 (H-01): mysql2 returns the JSON column already parsed.
  res.json(rows.map((r) => { r.answers = parseJsonArray(r.answers); return r; }));
});

// Review from the dashboard: update DB, grant the role + DM via Discord REST.
app.post('/api/guilds/:id/applications/:appId/review', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { decision, note } = req.body || {};
  if (!['accepted', 'denied'].includes(decision)) return res.status(400).json({ error: 'decision must be accepted or denied.' });
  const apps = await db.query('SELECT * FROM applications WHERE id = ? AND guild_id = ?', [req.params.appId, req.params.id]);
  const app = apps?.[0];
  if (!app) return res.status(404).json({ error: 'Application not found.' });
  if (app.status !== 'pending') return res.status(400).json({ error: `Already ${app.status}.` });
  const forms = await db.query('SELECT * FROM application_forms WHERE id = ?', [app.form_id]);
  const form = forms?.[0];
  await db.query("UPDATE applications SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = NOW() WHERE id = ?",
    [decision, req.session.user.id, note || null, app.id]);
  let roleGranted = false;
  if (decision === 'accepted' && form?.role_to_grant) {
    try { await discordApi.put(`/guilds/${req.params.id}/members/${app.user_id}/roles/${form.role_to_grant}`, {}, { headers: botHeaders() }); roleGranted = true; }
    catch (e) { console.warn('[dashboard] application role grant failed:', e.response?.data?.message || e.message); }
  }
  try {
    const dm = await discordApi.post('/users/@me/channels', { recipient_id: app.user_id }, { headers: botHeaders() });
    const msg = decision === 'accepted'
      ? `✅ Your application for **${form?.name || 'the server'}** was **accepted**!${roleGranted ? ' Your role has been granted.' : ''}${note ? `\nNote from staff: ${note}` : ''}`
      : `❌ Your application for **${form?.name || 'the server'}** was **denied**.${note ? `\nReason: ${note}` : ''}`;
    await discordApi.post(`/channels/${dm.data.id}/messages`, { content: msg }, { headers: botHeaders() });
  } catch { /* DMs closed — not fatal */ }
  res.json({ ok: true, roleGranted });
});

app.get('/api/guilds/:id/tickets', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  res.json(await db.query('SELECT * FROM tickets WHERE guild_id = ? ORDER BY id DESC LIMIT 50', [req.params.id]) || []);
});

// --- Automod API ---
const automodUtils = require('./utils/automod');
app.get('/api/guilds/:id/automod', requireAuth, requireGuildAccess, async (req, res) => {
  res.json(await automodUtils.getSettings(req.params.id));
});
app.post('/api/guilds/:id/automod', requireAuth, requireGuildAccess, async (req, res) => {
  const body = req.body || {};
  const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const channelIds = new Set(channels.map((c) => c.id));
  const roleIds = new Set(roles.map((r) => r.id));
  const patch = {};
  // M-13: rejected values are named in a 400 instead of being silently
  // dropped while the save reports success (same pattern as the main
  // settings handler).
  const rejected = [];
  const rejectOnce = (key) => { if (!rejected.includes(key)) rejected.push(key); };
  const setInt = (key, value, min, max) => {
    const n = parseInt(value, 10);
    if (!Number.isNaN(n) && n >= min && n <= max) patch[key] = n;
    else rejectOnce(key);
  };
  if ('enabled' in body) patch.enabled = Boolean(body.enabled);
  if ('spamMaxMessages' in body) setInt('spamMaxMessages', body.spamMaxMessages, 2, 50);
  if ('spamWindowSeconds' in body) setInt('spamWindowSeconds', body.spamWindowSeconds, 2, 120);
  if ('spamAction' in body) {
    if (['delete', 'warn', 'timeout', 'delete_warn', 'delete_timeout'].includes(body.spamAction)) patch.spamAction = body.spamAction;
    else rejectOnce('spamAction');
  }
  if ('spamTimeoutMinutes' in body) setInt('spamTimeoutMinutes', body.spamTimeoutMinutes, 1, 40320);
  if ('blockLinks' in body) patch.blockLinks = Boolean(body.blockLinks);
  if ('blockInvites' in body) patch.blockInvites = Boolean(body.blockInvites);
  if ('logChannelId' in body) {
    if (body.logChannelId === '' || channelIds.has(body.logChannelId)) patch.logChannelId = body.logChannelId || '';
    else rejectOnce('logChannelId');
  }
  if ('bannedWords' in body) {
    if (Array.isArray(body.bannedWords)) patch.bannedWords = body.bannedWords.map((w) => String(w).trim().toLowerCase()).filter(Boolean).slice(0, 200);
    else rejectOnce('bannedWords');
  }
  if ('exemptRoles' in body) {
    if (Array.isArray(body.exemptRoles)) {
      const valid = body.exemptRoles.filter((r) => roleIds.has(r));
      if (valid.length !== body.exemptRoles.length) rejectOnce('exemptRoles');
      patch.exemptRoles = valid;
    } else rejectOnce('exemptRoles');
  }
  if ('exemptChannels' in body) {
    if (Array.isArray(body.exemptChannels)) {
      const valid = body.exemptChannels.filter((c) => channelIds.has(c));
      if (valid.length !== body.exemptChannels.length) rejectOnce('exemptChannels');
      patch.exemptChannels = valid;
    } else rejectOnce('exemptChannels');
  }
  if (rejected.length) return res.status(400).json({ error: `Invalid value for: ${rejected.join(', ')} — nothing was saved.` });
  const { saved, settings } = await automodUtils.setSettings(req.params.id, patch);
  if (!saved) return res.status(503).json({ error: 'Settings saved in memory only — MySQL is not connected.' });
  res.json({ ok: true, settings });
});

// --- Log channels API (1.16.20) ---
// Master log channel + one per-type override per log type (Dyno-style).
// GET returns the raw settings plus the effective channel each type
// resolves to. POST accepts, per type, a channel id, 'master' (fall back
// to the master channel), or 'off' (never log that type); the master
// accepts a channel id or '' (none). Unknown channel ids are ignored.
const logChannelsUtils = require('./utils/logChannels');
app.get('/api/guilds/:id/log-channels', requireAuth, requireGuildAccess, async (req, res) => {
  const channels = await logChannelsUtils.getLogChannels(req.params.id);
  const effective = await logChannelsUtils.getEffectiveChannels(req.params.id, channels);
  res.json({ ...channels, effective, types: logChannelsUtils.LOG_TYPES });
});
app.post('/api/guilds/:id/log-channels', requireAuth, requireGuildAccess, async (req, res) => {
  const body = req.body || {};
  const isFormPost = req.is('application/x-www-form-urlencoded');
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const channelIds = new Set(channels.map((c) => c.id));
  const channelNames = new Map(channels.map((c) => [c.id, c.name]));
  const patch = {};
  // M-13: unknown ids are rejected with a 400 naming them, not silently
  // ignored. L-10: '' for a type now means "use master" (null) explicitly
  // — previously it was silently ignored (old value kept) while '' for
  // the master cleared it, an inconsistent trap for API callers.
  const rejected = [];
  if ('masterChannelId' in body) {
    if (body.masterChannelId === '' || channelIds.has(body.masterChannelId)) patch.master = body.masterChannelId || '';
    else rejected.push('masterChannelId');
  }
  for (const t of logChannelsUtils.LOG_TYPES) {
    const key = `log_${t.key}`;
    if (!(key in body)) continue;
    const v = body[key];
    if (v === 'master') patch[t.key] = null;
    else if (v === 'off') patch[t.key] = '';
    else if (v === '') patch[t.key] = null;
    else if (typeof v === 'string' && channelIds.has(v)) patch[t.key] = v;
    else rejected.push(key);
  }
  // 2.0.0: changelog announcements channel — a guild_settings column, not
  // a log_channels row, but it lives on this tab, so it saves through this
  // same POST (validated against the guild's real text channels, '' clears
  // it, unknown ids rejected with a 400 like the log channels above).
  const { isValidChangelogChannelId } = require('./utils/changelogPoster');
  const textChannelIds = new Set(channels.filter((c) => c.type === 0).map((c) => c.id));
  let changelogChannelId;
  let changelogTouched = false;
  if ('changelogChannelId' in body) {
    changelogTouched = true;
    const v = body.changelogChannelId;
    if (typeof v === 'string' && isValidChangelogChannelId(v, textChannelIds)) changelogChannelId = v;
    else rejected.push('changelogChannelId');
  }
  if (rejected.length) return res.status(400).json({ error: `Invalid value for: ${rejected.join(', ')} — nothing was saved.` });
  let savedChannels;
  try {
    const { saved, channels: next } = await logChannelsUtils.setLogChannels(req.params.id, patch);
    if (!saved) return res.status(503).json({ error: 'Settings saved in memory only — MySQL is not connected.' });
    savedChannels = next;
  } catch (err) {
    return res.status(500).json({ error: `Could not save log channels: ${err.message}` });
  }
  if (changelogTouched) {
    try {
      const { saved, settings: nextSettings } = await setGuildSettings(req.params.id, { changelogChannelId });
      if (!saved) return res.status(503).json({ error: 'Settings saved in memory only — MySQL is not connected.' });
      changelogChannelId = nextSettings.changelogChannelId;
    } catch (err) {
      return res.status(500).json({ error: `Could not save changelog channel: ${err.message}` });
    }
  }
  const effective = {};
  const effectiveLabels = {};
  for (const t of logChannelsUtils.LOG_TYPES) {
    effective[t.key] = logChannelsUtils.resolveFromChannels(savedChannels, t.key);
    effectiveLabels[t.key] = effective[t.key] ? `#${channelNames.get(effective[t.key]) || effective[t.key]}` : 'nowhere';
  }
  await staffUtils.audit(req.session.user.id, 'log-channels.save', req.params.id, `master=${savedChannels.master || 'none'} ${logChannelsUtils.LOG_TYPES.map((t) => `${t.key}=${savedChannels[t.key] === '' ? 'off' : savedChannels[t.key] || 'master'}`).join(' ')}${changelogTouched ? ` changelog=${changelogChannelId || 'none'}` : ''}`).catch(() => {});
  if (isFormPost) {
    const back = (req.get('Referer') || `/guilds/${req.params.id}/logs`).split('?')[0];
    return res.redirect(`${back}?saved=1`);
  }
  res.json({ ok: true, channels: savedChannels, effective, effectiveLabels, ...(changelogTouched ? { changelogChannelId } : {}) });
});

// --- Changelog re-post (2.0.3) ---
// Re-post the current version's changelog embed to the guild's configured
// changelog channel — the refresh for when the changelog text was edited
// after the startup post. Same message (embed + versions-history link
// button, built by the shared buildChangelogMessage) as the startup post,
// sent via the Discord REST API like the embed-creator route (the
// dashboard has no bot client). The content is parsed fresh from
// CHANGELOG.md at call time, so an edited entry posts its new text.
// 2.1.5: the bot's previous post(s) for this version are deleted first,
// so the re-post replaces the old announcement instead of leaving two.
// Staff-gated like the log-channels routes (requireAuth +
// requireGuildAccess = guild member with Manage Server).
app.post('/api/guilds/:id/changelog/repost', requireAuth, requireGuildAccess, async (req, res) => {
  const guildId = req.params.id;
  const version = require('../package.json').version;
  const { loadChangelog } = require('./utils/changelog');
  const { buildChangelogMessage } = require('./utils/changelogPoster');
  const entry = loadChangelog().find((e) => e.version === version);
  if (!entry) return res.status(400).json({ error: `No changelog entry for v${version} — nothing to re-post.` });
  let settings;
  try {
    settings = await getGuildSettings(guildId);
  } catch (err) {
    return res.status(500).json({ error: `Could not read this server's settings: ${err.message}` });
  }
  const channelId = settings?.changelogChannelId || '';
  if (!channelId) return res.status(400).json({ error: 'No changelog channel is set for this server — pick one on the Log Channels tab first.' });
  const { channels } = await guildChannelsRoles(guildId).catch(() => ({ channels: [], roles: [] }));
  const channel = channels.find((c) => c.id === channelId && c.type === 0);
  if (!channel) return res.status(400).json({ error: 'The saved changelog channel no longer exists in this server (or is not a text channel) — pick another one first.' });
  let deletedCount = 0;
  try {
    const list = await discordApi.get(`/channels/${channelId}/messages?limit=100`, { headers: botHeaders() });
    const title = `📣 What's new in v${version}`;
    for (const m of list.data || []) {
      if (m.author?.id !== config.clientId) continue;
      if (!(m.embeds || []).some((e) => e.title === title)) continue;
      try {
        await discordApi.delete(`/channels/${channelId}/messages/${m.id}`, { headers: botHeaders() });
        deletedCount++;
      } catch (e) {
        console.warn('[dashboard] changelog repost: could not delete old post', m.id, e.message);
      }
    }
  } catch (e) {
    console.warn('[dashboard] changelog repost: could not list messages to delete the old post:', e.message);
  }
  try {
    const msg = await discordApi.post(`/channels/${channelId}/messages`, buildChangelogMessage(entry), { headers: botHeaders() });
    try {
      await setGuildSettings(guildId, { lastChangelogVersion: version });
    } catch (e) {
      console.warn('[dashboard] changelog repost: posted but the version could not be recorded:', e.message);
    }
    await staffUtils.audit(req.session.user.id, 'changelog.repost', guildId, `v${version} to #${channel.name} msg=${msg.data.id} deleted=${deletedCount}`).catch(() => {});
    res.json({ ok: true, version, channelId, channelName: channel.name, messageId: msg.data.id, deletedCount });
  } catch (e) {
    const detail = e.response?.data?.message || e.message;
    const status = e.response?.status === 403 ? 403 : 400;
    res.status(status).json({ error: `Discord refused the send: ${detail}` });
  }
});

// --- Suggestions API ---
const suggUtils = require('./utils/suggestions');
app.get('/api/guilds/:id/suggestions', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const status = ['pending', 'approved', 'denied', 'implemented'].includes(req.query.status) ? req.query.status : null;
  const rows = await db.query(
    `SELECT * FROM suggestions WHERE guild_id = ? ${status ? 'AND status = ?' : ''} ORDER BY id DESC LIMIT 50`,
    status ? [req.params.id, status] : [req.params.id]) || [];
  res.json(rows);
});
app.post('/api/guilds/:id/suggestions/:suggId/review', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { decision } = req.body || {};
  if (!['approved', 'denied', 'implemented'].includes(decision)) return res.status(400).json({ error: 'decision must be approved, denied or implemented.' });
  const suggestion = await suggUtils.getSuggestion(parseInt(req.params.suggId, 10), req.params.id);
  if (!suggestion) return res.status(404).json({ error: 'Suggestion not found.' });
  // Review from the dashboard: update the DB, edit the suggestion embed
  // and DM the suggester via the Discord REST API (the dashboard has no
  // live discord.js client — the bot process does).
  const guildRes = await discordApi.get(`/guilds/${req.params.id}`, { headers: botHeaders() }).catch(() => null);
  if (!guildRes) return res.status(503).json({ error: 'Bot cannot reach this server right now.' });
  if (suggestion.status !== 'pending') return res.status(400).json({ error: `Already ${suggestion.status}.` });
  await db.query("UPDATE suggestions SET status = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?",
    [decision, req.session.user.id, suggestion.id]);
  const updated = { ...suggestion, status: decision };
  // Edit the embed via REST (best effort).
  if (suggestion.message_id) {
    try {
      const embed = suggUtils.suggestionEmbed(updated);
      await discordApi.patch(`/channels/${suggestion.suggestion_channel_id}/messages/${suggestion.message_id}`,
        { embeds: [embed.toJSON()], components: [] }, { headers: botHeaders() });
    } catch (e) { console.warn('[dashboard] suggestion embed update failed:', e.response?.data?.message || e.message); }
  }
  try {
    const dm = await discordApi.post('/users/@me/channels', { recipient_id: suggestion.user_id }, { headers: botHeaders() });
    await discordApi.post(`/channels/${dm.data.id}/messages`,
      { content: `Your suggestion **"${suggestion.title}"** (#${suggestion.id}) was **${decision}**.` }, { headers: botHeaders() });
  } catch { /* DMs closed — not fatal */ }
  res.json({ ok: true });
});


// --- Premium API (economy, starboard, custom commands, FAQ, scheduled) ---
const premiumUtils = require('./utils/premiumSettings');
const { sanitizeResponse } = require('./utils/customCommands');
const { getCommandNames } = require('./utils/commandNames');

app.get('/api/guilds/:id/premium', requireAuth, requireGuildAccess, async (req, res) => {
  res.json(await premiumUtils.getPremiumSettings(req.params.id));
});

app.post('/api/guilds/:id/premium', requireAuth, requireGuildAccess, async (req, res) => {
  const body = req.body || {};
  // No-JS fallback (see the settings endpoint above).
  const isFormPost = req.is('application/x-www-form-urlencoded');
  if (body.stickyRolesEnabled === 'on') body.stickyRolesEnabled = 'true';
  const { channels, roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  const channelIds = new Set(channels.map((c) => c.id));
  const roleIds = new Set(roles.map((r) => r.id));
  const patch = {};
  // M-13: rejected values are named in a 400 instead of being silently
  // dropped while the save reports success.
  const rejected = [];
  const rejectOnce = (key) => { if (!rejected.includes(key)) rejected.push(key); };
  const setChannel = (key, value) => { if (value === '' || channelIds.has(value)) patch[key] = value || ''; else rejectOnce(key); };
  const setRole = (key, value) => { if (value === '' || roleIds.has(value)) patch[key] = value || ''; else rejectOnce(key); };
  const setInt = (key, value, min, max) => {
    const n = parseInt(value, 10);
    if (!Number.isNaN(n) && n >= min && n <= max) patch[key] = n;
    else rejectOnce(key);
  };
  const setNonEmptyString = (key, value) => {
    if (typeof value === 'string' && value.trim()) patch[key] = value.trim().slice(0, 32);
    else rejectOnce(key);
  };
  if ('starboardChannelId' in body) setChannel('starboardChannelId', body.starboardChannelId);
  if ('starboardThreshold' in body) setInt('starboardThreshold', body.starboardThreshold, 1, 25);
  if ('starboardEmoji' in body) setNonEmptyString('starboardEmoji', body.starboardEmoji);
  if ('modlogChannelId' in body) setChannel('modlogChannelId', body.modlogChannelId);
  if ('autoroleId' in body) setRole('autoroleId', body.autoroleId);
  if ('stickyRolesEnabled' in body) patch.stickyRolesEnabled = body.stickyRolesEnabled === true || body.stickyRolesEnabled === 'true';
  if ('economyStartingBalance' in body) setInt('economyStartingBalance', body.economyStartingBalance, 0, 100000);
  if ('economyDailyMin' in body) setInt('economyDailyMin', body.economyDailyMin, 0, 100000);
  if ('economyDailyMax' in body) setInt('economyDailyMax', body.economyDailyMax, 0, 100000);
  if ('economyWorkMin' in body) setInt('economyWorkMin', body.economyWorkMin, 0, 100000);
  if ('economyWorkMax' in body) setInt('economyWorkMax', body.economyWorkMax, 0, 100000);
  if ('economyCurrencyName' in body) setNonEmptyString('economyCurrencyName', body.economyCurrencyName);
  if ('economyCurrencyEmoji' in body) setNonEmptyString('economyCurrencyEmoji', body.economyCurrencyEmoji);
  if (rejected.length) return res.status(400).json({ error: `Invalid value for: ${rejected.join(', ')} — nothing was saved.` });
  const { saved, settings } = await premiumUtils.setPremiumSettings(req.params.id, patch);
  if (!saved) return res.status(503).json({ error: 'Settings saved in memory only — MySQL is not connected.' });
  if (isFormPost) {
    const back = (req.get('Referer') || `/guilds/${req.params.id}`).split('?')[0];
    return res.redirect(`${back}?saved=1`);
  }
  res.json({ ok: true, settings });
});

// Shop items (economy).
app.get('/api/guilds/:id/shop', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  res.json(await db.query('SELECT * FROM shop_items WHERE guild_id = ? ORDER BY price ASC', [req.params.id]) || []);
});

app.post('/api/guilds/:id/shop', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { name, description, price, roleId } = req.body || {};
  const n = parseInt(price, 10);
  if (!name || typeof name !== 'string' || !name.trim() || Number.isNaN(n) || n < 1) {
    return res.status(400).json({ error: 'Name and a price of at least 1 are required.' });
  }
  const { roles } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [], roles: [] }));
  if (roleId && !roles.some((r) => r.id === roleId)) return res.status(400).json({ error: 'Role does not exist in this server.' });
  const result = await db.query(
    'INSERT INTO shop_items (guild_id, name, description, price, role_id, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    [req.params.id, name.trim().slice(0, 128), (description || '').slice(0, 512) || null, n, roleId || null, req.session.user.id],
  );
  res.json({ ok: true, id: result.insertId });
});

app.delete('/api/guilds/:id/shop/:itemId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await db.query('DELETE FROM shop_items WHERE id = ? AND guild_id = ?', [req.params.itemId, req.params.id]);
  res.json({ ok: true });
});

// Custom commands.
app.get('/api/guilds/:id/custom-commands', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  res.json(await db.query('SELECT trigger_word, response, use_count FROM custom_commands WHERE guild_id = ? ORDER BY trigger_word', [req.params.id]) || []);
});

app.post('/api/guilds/:id/custom-commands', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const trigger = String(req.body?.trigger || '').trim().toLowerCase();
  const response = sanitizeResponse(String(req.body?.response || ''));
  if (!/^[a-z0-9_-]+$/.test(trigger)) return res.status(400).json({ error: 'Trigger must be a single word (letters, numbers, - or _).' });
  if (getCommandNames().has(trigger)) return res.status(400).json({ error: `"${trigger}" is a built-in command — pick a different trigger.` });
  if (!response.trim()) return res.status(400).json({ error: 'Response is required.' });
  await db.query(
    'INSERT INTO custom_commands (guild_id, trigger_word, response, created_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE response = VALUES(response), created_by = VALUES(created_by)',
    [req.params.id, trigger, response.slice(0, 2000), req.session.user.id],
  );
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/custom-commands/:trigger', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await db.query('DELETE FROM custom_commands WHERE guild_id = ? AND trigger_word = ?', [req.params.id, req.params.trigger.toLowerCase()]);
  res.json({ ok: true });
});

// FAQ responses.
app.get('/api/guilds/:id/faq', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  res.json(await db.query('SELECT id, trigger_phrase, response, match_type, use_count FROM faq_responses WHERE guild_id = ? ORDER BY created_at ASC', [req.params.id]) || []);
});

app.post('/api/guilds/:id/faq', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const trigger = String(req.body?.trigger || '').trim();
  const response = sanitizeResponse(String(req.body?.response || ''));
  const matchType = req.body?.matchType === 'exact' ? 'exact' : 'contains';
  if (!trigger || trigger.length > 100) return res.status(400).json({ error: 'Trigger is required (max 100 chars).' });
  if (!response.trim()) return res.status(400).json({ error: 'Response is required.' });
  const count = await db.query('SELECT COUNT(*) AS c FROM faq_responses WHERE guild_id = ?', [req.params.id]);
  if ((count?.[0]?.c || 0) >= 50) return res.status(400).json({ error: 'This server already has 50 FAQ responses — remove one first.' });
  await db.query(
    'INSERT INTO faq_responses (guild_id, trigger_phrase, response, match_type, created_by) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE response = VALUES(response), match_type = VALUES(match_type), created_by = VALUES(created_by)',
    [req.params.id, trigger, response.slice(0, 2000), matchType, req.session.user.id],
  );
  const { invalidateFaqs } = require('./utils/faq');
  invalidateFaqs(req.params.id);
  res.json({ ok: true });
});

app.delete('/api/guilds/:id/faq/:faqId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await db.query('DELETE FROM faq_responses WHERE id = ? AND guild_id = ?', [req.params.faqId, req.params.id]);
  const { invalidateFaqs } = require('./utils/faq');
  invalidateFaqs(req.params.id);
  res.json({ ok: true });
});

// Scheduled messages / announcements (3.1.0 CRUD). Every route is
// requireAuth + requireGuildAccess (Manage Guild in that server, bot
// present) — the same admin gate as the rest of the settings pages.
// Channel ids are verified against the guild's real text/announcement
// channels, never trusted from the client. Mutations are audited.
app.get('/api/guilds/:id/scheduled', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  res.json(await scheduledMessagesUtil.listScheduled(req.params.id));
});

async function validateScheduledBody(req, res) {
  const checked = scheduledMessagesUtil.validateScheduledInput(req.body || {});
  if (!checked.ok) {
    res.status(400).json({ error: checked.error });
    return null;
  }
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [] }));
  const channel = channels.find((c) => c.id === checked.value.channelId && (c.type === 0 || c.type === 5));
  if (!channel) {
    res.status(400).json({ error: 'That channel does not exist in this server (or is not a text channel).' });
    return null;
  }
  return checked.value;
}

app.post('/api/guilds/:id/scheduled', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const value = await validateScheduledBody(req, res);
  if (!value) return;
  const id = await scheduledMessagesUtil.createScheduled(req.params.id, req.session.user.id, value);
  if (!id) return res.status(503).json({ error: 'Could not save the scheduled message — try again.' });
  await staffUtils.audit(actorId(req), 'scheduled.create', String(id),
    `guild=${req.params.id} channel=${value.channelId} recurrence=${value.recurrence} timezone=${value.timezone} next=${value.sendAt.toISOString()}`).catch(() => {});
  res.json({ ok: true, id, sendAt: value.sendAt.toISOString() });
});

app.post('/api/guilds/:id/scheduled/:msgId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const existing = await scheduledMessagesUtil.getScheduled(req.params.id, req.params.msgId);
  if (!existing) return res.status(404).json({ error: 'Scheduled message not found in this server.' });
  if (existing.sent) return res.status(400).json({ error: 'That message already sent — create a new one instead.' });
  const value = await validateScheduledBody(req, res);
  if (!value) return;
  const updated = await scheduledMessagesUtil.updateScheduled(req.params.id, req.params.msgId, value);
  if (!updated) return res.status(404).json({ error: 'Scheduled message not found in this server.' });
  await staffUtils.audit(actorId(req), 'scheduled.edit', String(req.params.msgId),
    `guild=${req.params.id} channel=${value.channelId} recurrence=${value.recurrence} timezone=${value.timezone} next=${value.sendAt.toISOString()}`).catch(() => {});
  res.json({ ok: true, id: Number(req.params.msgId), sendAt: value.sendAt.toISOString() });
});

app.post('/api/guilds/:id/scheduled/:msgId/pause', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const paused = req.body?.paused === true || req.body?.paused === 'true';
  const row = await scheduledMessagesUtil.setScheduledPaused(req.params.id, req.params.msgId, paused);
  if (!row) return res.status(404).json({ error: 'Scheduled message not found in this server (or already sent).' });
  await staffUtils.audit(actorId(req), paused ? 'scheduled.pause' : 'scheduled.resume', String(req.params.msgId),
    `guild=${req.params.id} next=${new Date(row.send_at).toISOString()}`).catch(() => {});
  res.json({ ok: true, id: Number(req.params.msgId), paused: row.paused, sendAt: new Date(row.send_at).toISOString() });
});

app.delete('/api/guilds/:id/scheduled/:msgId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const deleted = await scheduledMessagesUtil.deleteScheduled(req.params.id, req.params.msgId);
  if (!deleted) return res.status(404).json({ error: 'Scheduled message not found in this server (or already sent).' });
  await staffUtils.audit(actorId(req), 'scheduled.delete', String(req.params.msgId), `guild=${req.params.id}`).catch(() => {});
  res.json({ ok: true });
});


// --- Presence (Staff area) ---
// The dashboard runs standalone, so it can't set the bot's presence
// directly: the current activity is read from the presence_state table
// (written by the bot on every rotation), "rotate now" sets a flag the bot
// checks each tick, and template edits are written to config.json — the
// bot re-reads config.json from disk on every rotation tick.
function parsePresenceTemplates(raw) {
  if (typeof raw !== 'string') return null;
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 20);
  if (!lines.length) return null;
  const activities = [];
  for (const line of lines) {
    const m = /^(Playing|Watching|Listening|Competing)\s*:\s*(.+)$/i.exec(line);
    if (m) activities.push({ text: m[2].trim().slice(0, 128), type: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() });
    else activities.push(line.slice(0, 128));
  }
  return activities;
}

app.post('/api/staff/presence/rotate', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable — the bot checks the rotate flag in MySQL.' });
  await db.query('INSERT INTO presence_state (id, rotate_requested_at) VALUES (1, NOW()) ON DUPLICATE KEY UPDATE rotate_requested_at = NOW()');
  await staffUtils.audit(actorId(req), 'presence.rotate', '', 'rotate now requested');
  res.json({ ok: true });
});

app.post('/api/staff/presence/templates', requireStaffWrite, async (req, res) => {
  const activities = parsePresenceTemplates(req.body?.templates);
  if (!activities) return res.status(400).json({ error: 'Add at least one template (one per line).' });
  const configPath = path.join(__dirname, '..', 'config.json');
  let current;
  try { current = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
  catch { return res.status(500).json({ error: 'Could not read config.json.' }); }
  current.presence = { ...(current.presence || {}), rotateSeconds: current.presence?.rotateSeconds ?? 60, activities };
  try { fs.writeFileSync(configPath, JSON.stringify(current, null, 2) + '\n'); }
  catch (e) { return res.status(500).json({ error: `Could not write config.json: ${e.message}` }); }
  Object.assign(config, current); // update this process's in-memory config too
  await staffUtils.audit(actorId(req), 'presence.templates', '', `${activities.length} templates saved`);
  res.json({ ok: true, activities });
});


// --- Staff area (owner + approved staff only) --------------------------------
app.get('/staff', requireStaff, async (req, res) => {
  const data = { botConnected: false, shardInfo: 'Bot not connected — the dashboard runs standalone (npm run dashboard), separate from the bot process. Shard/live status comes from the bot itself; totals below come from the MySQL logs.' };
  // Bot health (1.16.5): ask the bot's localhost health endpoint whether it
  // is online. fetchBotHealth never throws and aborts after ~2s, so a dead
  // bot just leaves the page on the "not connected" wording above — the page
  // still renders fast and nothing else on it is affected.
  const health = await fetchBotHealth(healthPort(config));
  if (health) {
    const shards = health.shards || [];
    const ready = shards.filter((s) => s.ready).length;
    const uptime = formatUptime(health.uptimeSeconds, { style: 'dashboard', unit: 's', invalid: '—' });
    const version = health.version || '?';
    data.botConnected = true;
    data.botHealth = health;
    data.botHealthUptime = uptime;
    data.shardInfo = health.online
      ? `Bot online — v${version} · uptime ${uptime} · ${ready}/${shards.length} shard${shards.length === 1 ? '' : 's'} ready${typeof health.guilds === 'number' ? ` · ${health.guilds} guild${health.guilds === 1 ? '' : 's'}` : ''}.`
      : `Bot process is running but no shards are ready — v${version} · uptime ${uptime}.`;
  }
  if (db.isEnabled()) {
    const totalCommands = (await db.query('SELECT COUNT(*) AS c FROM command_logs'))?.[0]?.c ?? 0;
    const totalGuilds = (await db.query('SELECT COUNT(DISTINCT guild_id) AS c FROM guild_stats'))?.[0]?.c ?? 0;
    const songs = (await db.query('SELECT COALESCE(SUM(songs_played), 0) AS s FROM guild_stats'))?.[0]?.s ?? 0;
    const totalUsers = (await db.query('SELECT COUNT(*) AS c FROM user_stats'))?.[0]?.c ?? 0;
    const topCommands = await db.query('SELECT command_name, COUNT(*) AS c FROM command_logs GROUP BY command_name ORDER BY c DESC LIMIT 10') || [];
    const topGuilds = await db.query('SELECT guild_id, COUNT(*) AS c FROM command_logs GROUP BY guild_id ORDER BY c DESC LIMIT 10') || [];
    const recent = await db.query('SELECT guild_id, user_id, username, command_name, success, error_message, created_at FROM command_logs ORDER BY id DESC LIMIT 50') || [];
    const errors = recent.filter((r) => !r.success);
    const errors24h = (await db.query("SELECT COUNT(*) AS c FROM error_logs WHERE created_at >= NOW() - INTERVAL 24 HOUR"))?.[0]?.c ?? 0;
    const presenceRows = await db.query('SELECT current_text, current_type, updated_at FROM presence_state WHERE id = 1') || [];
    const presenceState = presenceRows[0] || null;
    Object.assign(data, { totalCommands, totalGuilds, songs, totalUsers, topCommands, topGuilds, recent, errors, errors24h, presenceState, presenceTemplates: (config.presence?.activities || []) });
  }
  res.render('staff', { user: req.session.user, section: 'overview', data, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// Auto-translate rows are warn-level 429s that repeat constantly and flood
// the list, so they get their own section below the main table. A row is
// auto-translate when it came from the auto-translate handler: command
// 'translate' with a message starting "Auto-translate failed: ". The
// /translate slash command's own failures are logged as "/translate
// failed: ..." by the interaction handler, so the message prefix is what
// keeps the two apart. The split is by row content, so old rows move to
// the new section automatically — no migration, no new column. New rows
// also carry context { source: 'auto-translate' } (see src/utils/translate.js).
const AUTO_TRANSLATE_PREDICATE = `(command_name = 'translate' AND message LIKE 'Auto-translate failed:%')`;
const ERROR_LOG_COLUMNS = 'id, level, shard_id, guild_id, command_name, user_id, message, created_at, resolved';

app.get('/staff/errors', requireStaff, async (req, res) => {
  const { level, command, shard } = req.query;
  let rows = [];
  let autoTranslate = [];
  if (db.isEnabled()) {
    const where = [];
    const params = [];
    if (level && ['error', 'warn', 'info'].includes(level)) { where.push('level = ?'); params.push(level); }
    if (command) { where.push('command_name = ?'); params.push(command); }
    // L-13: parseInt('abc') is NaN — binding it silently returns an
    // empty list. A non-numeric shard means "no shard filter".
    const shardNum = parseShardFilter(shard);
    if (shardNum !== null) { where.push('shard_id = ?'); params.push(shardNum); }
    const mainWhere = [...where, `NOT ${AUTO_TRANSLATE_PREDICATE}`];
    const autoWhere = [...where, AUTO_TRANSLATE_PREDICATE];
    rows = await db.query(
      `SELECT ${ERROR_LOG_COLUMNS} FROM error_logs WHERE ${mainWhere.join(' AND ')} ORDER BY id DESC LIMIT 100`,
      params) || [];
    autoTranslate = await db.query(
      `SELECT ${ERROR_LOG_COLUMNS} FROM error_logs WHERE ${autoWhere.join(' AND ')} ORDER BY id DESC LIMIT 25`,
      params) || [];
  }
  res.render('staff', { user: req.session.user, section: 'errors', data: { errors: rows, autoTranslate, filters: { level: level || '', command: command || '', shard: shard || '' } }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.get('/staff/errors/:id', requireStaff, async (req, res) => {
  let row = null;
  if (db.isEnabled()) {
    const rows = await db.query('SELECT * FROM error_logs WHERE id = ?', [req.params.id]);
    row = rows?.[0] || null;
  }
  if (!row) return res.status(404).send('Error log not found.');
  // The context column comes back from MySQL as a parsed object, which
  // EJS would print as "[object Object]" — normalise it to a display
  // string first (pretty JSON for objects, raw text otherwise, null hides
  // the Context section).
  row.context = formatErrorContext(row.context);
  res.render('staff', { user: req.session.user, section: 'error-detail', data: { error: row }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// M-19: purging ALL error logs (ids omitted) also clears
// logs/bot-errors.log — destructive and global, so owner-only. Purging
// selected ids stays behind requireStaffWrite.
async function requireOwnerForPurgeAll(req, res, next) {
  if (req.body?.ids === undefined) return requireOwner(req, res, next);
  return next();
}
app.post('/api/staff/errors/purge', requireStaffWrite, requireOwnerForPurgeAll, async (req, res) => {
  const ids = req.body?.ids;
  if (ids !== undefined && (!Array.isArray(ids) || !ids.length || !ids.every((v) => Number.isInteger(Number(v)) && Number(v) > 0))) {
    return res.status(400).json({ error: 'ids must be a non-empty array of error log ids (omit ids only to purge all — owner only).' });
  }
  try {
    const result = await errorLogger.purgeErrorLogs(ids);
    await staffUtils.audit(actorId(req), 'errors.purge', null,
      result.mode === 'all'
        ? `deleted=${result.deleted} fileCleared=${result.fileCleared} dbAvailable=${result.dbAvailable}`
        : `ids=${ids.join(',')} deleted=${result.deleted}`);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Purge failed.' });
  }
});

app.post('/api/staff/errors/:id/resolve', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await db.query('UPDATE error_logs SET resolved = 1, resolved_by = ? WHERE id = ?', [actorId(req), req.params.id]);
  await staffUtils.audit(actorId(req), 'error.resolve', req.params.id, null);
  res.json({ ok: true });
});

app.get('/staff/commands', requireStaff, async (req, res) => {
  const rows = db.isEnabled() ? (await db.query("SELECT command_name, guild_id, enabled FROM command_toggles WHERE guild_id = ''") || []) : [];
  const map = Object.fromEntries(rows.map((r) => [r.command_name, r.enabled === 1]));
  res.render('staff', { user: req.session.user, section: 'commands', data: { catalog: COMMAND_CATALOG, toggles: map }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.get('/staff/features', requireStaff, async (req, res) => {
  const rows = db.isEnabled() ? (await db.query("SELECT feature, enabled FROM feature_toggles WHERE guild_id = ''") || []) : [];
  const map = Object.fromEntries(rows.map((r) => [r.feature, r.enabled === 1]));
  res.render('staff', { user: req.session.user, section: 'features', data: { features: FEATURES, toggles: map }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.get('/staff/manage', requireOwner, async (req, res) => {
  const list = await staffUtils.listStaff();
  const auditRows = db.isEnabled() ? (await db.query('SELECT * FROM staff_audit ORDER BY id DESC LIMIT 50') || []) : [];
  // Show names next to IDs: resolve each staff member and each adder once
  // per render (de-duplicated inside resolveUserLabels). Unresolvable IDs
  // fall back to the raw ID with an "unknown user" note — never crash.
  const labels = await resolveUserLabels(list.flatMap((s) => [s.user_id, s.added_by]));
  const staff = list.map((s) => ({
    ...s,
    user_label: labels.get(String(s.user_id)),
    // added_by is NULL for rows added outside the dashboard (manual SQL /
    // old data): the dashboard's only add path always records the adder.
    added_by_label: s.added_by ? labels.get(String(s.added_by)) : 'System / config',
  }));
  res.render('staff', { user: req.session.user, section: 'manage', data: { staff, audit: auditRows, ownerId: config.ownerId, bootstrap: config.staffUserIds || [] }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// --- Local dashboard accounts (1.16.6) ------------------------------------
// Username + password accounts with Admin / Staff / Viewer roles, managed
// here by the Discord owner or a local admin. Discord login is untouched
// and still works alongside these. Bootstrap: the owner logs in with
// Discord once and creates the first local admin here.
app.get('/staff/accounts', requireAdmin, async (req, res) => {
  const accounts = await localAccounts.listAccounts();
  res.render('staff', { user: req.session.user, section: 'accounts', data: { accounts, selfId: getLocalAccount(req)?.id || null }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.post('/api/staff/accounts', requireAdmin, createAccountApi);
app.post('/api/staff/accounts/:id/role', requireAdmin, setAccountRoleApi);
app.post('/api/staff/accounts/:id/status', requireAdmin, setAccountStatusApi);
app.post('/api/staff/accounts/:id/reset-password', requireAdmin, resetAccountPasswordApi);
app.delete('/api/staff/accounts/:id', requireAdmin, deleteAccountApi);

app.get('/staff/backups', requireStaff, async (req, res) => {
  const logs = db.isEnabled() ? (await db.query('SELECT * FROM backup_logs ORDER BY id DESC LIMIT 30') || []) : [];
  let files = [];
  try {
    files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.sql.gz')).map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, size: st.size, mtime: st.mtime };
    }).sort((a, b) => b.mtime - a.mtime);
  } catch {}
  const serverBackups = db.isEnabled() ? (await db.query('SELECT * FROM server_backups ORDER BY created_at DESC LIMIT 20') || []) : [];
  const guilds = await botGuilds();
  res.render('staff', { user: req.session.user, section: 'backups', data: { logs, files, serverBackups, guilds, retentionDays: retentionDays(), scheduleTime: (config.backups?.time || '03:00') }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// H-19: the full DB dump contains every table, including
// dashboard_accounts.password_hash — it was downloadable by any staff
// member, including a read-only local Viewer. Owner-only now, and audited.
// (Behaviour change for non-owner staff — flag in the 2.0.0 changelog.)
app.get('/staff/backups/download/:filename', requireOwner, async (req, res) => {
  const filename = path.basename(req.params.filename);
  if (!filename.endsWith('.sql.gz')) return res.status(400).send('Invalid backup file.');
  const full = path.join(BACKUP_DIR, filename);
  if (!fs.existsSync(full)) return res.status(404).send('Backup not found.');
  await staffUtils.audit(actorId(req), 'backup.download', filename, `${fs.statSync(full).size} bytes`).catch(() => {});
  res.download(full, filename);
});

app.post('/api/staff/backup-now', requireStaffWrite, async (req, res) => {
  const result = await runBackup();
  if (!result.ok) return res.status(500).json({ error: result.error });
  await staffUtils.audit(actorId(req), 'backup.manual', result.filename, `${result.sizeBytes} bytes`);
  res.json({ ok: true, filename: result.filename, sizeBytes: result.sizeBytes });
});

// --- Ticket transcripts --------------------------------------------------------
// Transcripts are HTML files in transcripts/ (written on ticket close);
// ticket_transcripts indexes them. The list pages backfill the index from
// any files on disk that aren't indexed yet, so old transcripts show up too.
// Staff see every server's transcripts (/staff/transcripts, requireStaff);
// since 2.2.4 a server's own admins (Manage Guild, via requireGuildAccess)
// also get a Transcripts tab scoped to their server only — every guild
// query below carries the URL's guild_id, so a transcript ID from another
// server 404s instead of leaking.
const { backfillTranscripts } = require('./utils/transcripts');

// Compact UTC fallback for a transcript's closed_at ("Dec 8, 2026, 3:23 PM
// UTC"). The browser replaces it with the viewer's local time (see
// timestamp-md.js [data-unix-ts]); this text is what shows if JS is off or
// the script is stale. MySQL returns TIMESTAMP as a Date; strings are
// handled too in case the driver config ever changes.
const TRANSCRIPT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function transcriptClosedDate(value) {
  const d = value instanceof Date ? value : new Date(typeof value === 'string' ? value.replace(' ', 'T') + 'Z' : value);
  return Number.isNaN(d.getTime()) ? null : d;
}
function transcriptClosedUnix(value) {
  const d = transcriptClosedDate(value);
  return d ? Math.floor(d.getTime() / 1000) : null;
}
function transcriptClosedShortUtc(value) {
  const d = transcriptClosedDate(value);
  if (!d) return '—';
  let h = d.getUTCHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${TRANSCRIPT_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${h}:${String(d.getUTCMinutes()).padStart(2, '0')} ${ampm} UTC`;
}

// Shared transcript list for the staff page (guildId '' = all servers) and
// the per-server Transcripts tab (guildId = the URL's guild, always set).
// Newest first, capped at 100, optional search by ticket/user/closer ID.
// Rows come back decorated with user_label / closed_by_label /
// closed_unix / closed_at_short for the templates.
async function listTranscripts({ guildId = '', q = '' } = {}) {
  let rows = [];
  let capped = false;
  if (db.isEnabled()) {
    await backfillTranscripts().catch(() => {});
    const where = [];
    const params = [];
    if (guildId) { where.push('guild_id = ?'); params.push(guildId); }
    if (q) {
      if (/^\d+$/.test(q)) { where.push('(ticket_id = ? OR user_id = ? OR closed_by = ?)'); params.push(q, q, q); }
      else { where.push('user_id LIKE ?'); params.push(`%${q}%`); }
    }
    rows = await db.query(
      `SELECT * FROM ticket_transcripts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY closed_at DESC, id DESC LIMIT 100`,
      params) || [];
    capped = rows.length >= 100;
    // Dedupe by ticket per server, newest first (2.0.9): a ticket closed,
    // reopened and closed again writes a second transcript file, so the
    // index holds two rows for one ticket. Rows arrive closed_at DESC, so
    // the first occurrence of each (guild, ticket) is the latest close.
    // ticket_id NULL is never deduped — it means "unknown ticket", not
    // the same ticket.
    const seen = new Set();
    rows = rows.filter((t) => {
      if (t.ticket_id == null) return true;
      const key = `${t.guild_id}:${t.ticket_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  // Resolve the opener / closer IDs to "Name (id)" labels with the same
  // guild-aware resolver the staff list and birthdays tabs use (server
  // nickname first, then global name, then username). IDs are grouped by
  // guild and de-duplicated inside the resolver, so one page render costs
  // one REST lookup per distinct member. A failed lookup never breaks the
  // page: unresolvable IDs fall back to the plain numeric ID.
  const idsByGuild = new Map();
  for (const t of rows) {
    if (!idsByGuild.has(String(t.guild_id))) idsByGuild.set(String(t.guild_id), new Set());
    if (t.user_id) idsByGuild.get(String(t.guild_id)).add(String(t.user_id));
    if (t.closed_by) idsByGuild.get(String(t.guild_id)).add(String(t.closed_by));
  }
  const labels = new Map();
  for (const [gid, ids] of idsByGuild) {
    try {
      const resolved = await resolveGuildMemberLabels(gid, [...ids]);
      for (const [id, label] of resolved) labels.set(`${gid}:${id}`, label);
    } catch { /* fall back to plain IDs below */ }
  }
  for (const t of rows) {
    t.user_label = t.user_id ? (labels.get(`${t.guild_id}:${t.user_id}`) || String(t.user_id)) : '—';
    t.closed_by_label = t.closed_by ? (labels.get(`${t.guild_id}:${t.closed_by}`) || String(t.closed_by)) : '—';
    t.closed_unix = transcriptClosedUnix(t.closed_at);
    t.closed_at_short = transcriptClosedShortUtc(t.closed_at);
  }
  return { rows, capped };
}

app.get('/staff/transcripts', requireStaff, async (req, res) => {
  const guilds = await botGuilds();
  const guildId = req.query.guild || '';
  const q = (req.query.q || '').trim();
  const { rows, capped } = await listTranscripts({ guildId, q });
  // Server names: the filter dropdown already lists them (botGuilds), so
  // map guild_id -> name here; unknown guilds fall back to the plain ID.
  const guildName = new Map(guilds.map((g) => [String(g.id), g.name]));
  for (const t of rows) t.guild_name = guildName.get(String(t.guild_id)) || String(t.guild_id);
  res.render('staff', { user: req.session.user, section: 'transcripts', data: { transcripts: rows, guilds, guildId, q, capped }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// One transcript row -> response, shared by the staff routes and the
// per-server routes. Callers are responsible for scoping the row lookup:
// staff may fetch any ID; the guild routes add AND guild_id = ? so an ID
// belonging to another server is indistinguishable from a missing one.
function sendTranscriptView(res, row) {
  if (!require('fs').existsSync(row.file_path)) return res.status(404).send('Transcript file is gone from disk.');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(require('fs').readFileSync(row.file_path, 'utf8'));
}

async function sendTranscriptDownload(res, row) {
  if (!require('fs').existsSync(row.file_path)) return res.status(404).send('Transcript file is gone from disk.');
  // Download filename uses the opener's name (2.0.10): "Name-ticket-7.html"
  // instead of the on-disk "guild-user-timestamp.html". The name comes
  // from the same guild-aware resolver the list page uses; an ID the bot
  // can't resolve falls back to the plain numeric user ID. The on-disk
  // filename is untouched — only the download name changes.
  let opener = String(row.user_id || '');
  if (row.user_id) {
    try {
      const labels = await resolveGuildMemberLabels(String(row.guild_id), [String(row.user_id)]);
      opener = transcriptLabelName(labels.get(String(row.user_id)), String(row.user_id)) || opener;
    } catch { /* fall back to the numeric ID */ }
  }
  const safe = safeFilenamePart(opener, row.user_id);
  const ticketPart = row.ticket_id != null ? `ticket-${row.ticket_id}` : `transcript-${row.id}`;
  res.download(row.file_path, `${safe}-${ticketPart}.html`);
}

app.get('/staff/transcripts/:id', requireStaff, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const rows = await db.query('SELECT * FROM ticket_transcripts WHERE id = ?', [req.params.id]);
  const row = rows?.[0];
  if (!row) return res.status(404).send('Transcript not found.');
  sendTranscriptView(res, row);
});

app.get('/staff/transcripts/:id/download', requireStaff, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const rows = await db.query('SELECT * FROM ticket_transcripts WHERE id = ?', [req.params.id]);
  const row = rows?.[0];
  if (!row) return res.status(404).send('Transcript not found.');
  await sendTranscriptDownload(res, row);
});

// Per-server view/download (2.2.4): same auth + guild-access check as the
// rest of the server settings (requireAuth + requireGuildAccess = member
// with Manage Guild), and the lookup is scoped to the URL's guild — a
// transcript ID from another server 404s even for an admin of some other
// server. The list itself is the 'transcripts' settings module above.
app.get('/guilds/:id/transcripts/:transcriptId', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const rows = await db.query('SELECT * FROM ticket_transcripts WHERE id = ? AND guild_id = ?', [req.params.transcriptId, req.params.id]);
  const row = rows?.[0];
  if (!row) return res.status(404).send('Transcript not found.');
  sendTranscriptView(res, row);
});

app.get('/guilds/:id/transcripts/:transcriptId/download', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const rows = await db.query('SELECT * FROM ticket_transcripts WHERE id = ? AND guild_id = ?', [req.params.transcriptId, req.params.id]);
  const row = rows?.[0];
  if (!row) return res.status(404).send('Transcript not found.');
  await sendTranscriptDownload(res, row);
});

// --- Bug reports (staff, 2.1.0) ------------------------------------------------
// Public reports from /support, triaged here. Status changes are plain form
// POSTs (progressive enhancement, like the anti-nuke settings form).
app.get('/staff/support', requireStaff, async (req, res) => {
  const status = ['open', 'in_progress', 'resolved'].includes(req.query.status) ? req.query.status : '';
  let rows = [];
  if (db.isEnabled()) {
    rows = await db.query(
      `SELECT * FROM support_reports ${status ? 'WHERE status = ?' : ''} ORDER BY created_at DESC, id DESC LIMIT 100`,
      status ? [status] : []) || [];
  }
  res.render('staff', { user: req.session.user, section: 'support', data: { reports: rows, status }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.get('/staff/support/:id', requireStaff, async (req, res) => {
  let row = null;
  if (db.isEnabled()) {
    const rows = await db.query('SELECT * FROM support_reports WHERE id = ?', [req.params.id]);
    row = rows?.[0] || null;
  }
  if (!row) return res.status(404).send('Bug report not found.');
  res.render('staff', { user: req.session.user, section: 'support-detail', data: { report: row }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.post('/staff/support/:id/status', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const status = req.body?.status;
  if (!['open', 'in_progress', 'resolved'].includes(status)) return res.status(400).send('Unknown status.');
  await db.query('UPDATE support_reports SET status = ?, resolved_by = ? WHERE id = ?',
    [status, status === 'resolved' ? actorId(req) : null, req.params.id]);
  await staffUtils.audit(actorId(req), 'support.status', req.params.id, `status=${status}`);
  res.redirect(`/staff/support/${req.params.id}?saved=1`);
});

// --- Feature suggestions (staff, 2.2.31) --------------------------------------
// Ideas for the bot from /suggest (dashboard) and /suggest feature
// (Discord). Staff set the status — new / reviewed / planned / added /
// declined — which users see on /suggest and on every posted embed
// (3.1.0 fan-out: added/declined also removes the vote buttons
// everywhere), or delete spam. Plain form POSTs, like bug-report
// triage above.
app.get('/staff/suggestions', requireStaff, async (req, res) => {
  const status = featureSuggestions.SUGGESTION_STATUSES.includes(req.query.status) ? req.query.status : '';
  let rows = [];
  if (db.isEnabled()) {
    rows = await db.query(
      `SELECT * FROM feature_suggestions ${status ? 'WHERE status = ?' : ''}
        ORDER BY created_at DESC, id DESC LIMIT 100`,
      status ? [status] : [],
    ) || [];
  }
  res.render('staff', {
    user: req.session.user,
    section: 'suggestions',
    data: {
      suggestions: rows,
      status,
      statuses: featureSuggestions.SUGGESTION_STATUSES,
      statusLabel: featureSuggestions.STATUS_LABEL,
      categoryLabel: featureSuggestions.categoryLabel,
    },
    isStaff: true,
    inviteUrl: inviteUrl(),
    saved: req.query.saved === '1',
  });
});

app.post('/staff/suggestions/:id/status', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const status = req.body?.status;
  if (!featureSuggestions.SUGGESTION_STATUSES.includes(status)) return res.status(400).send('Unknown status.');
  const suggestion = await featureSuggestions.getFeatureSuggestion(parseInt(req.params.id, 10));
  if (!suggestion) return res.status(404).send('Feature suggestion not found.');
  await db.query(
    'UPDATE feature_suggestions SET status = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
    [status, actorId(req), suggestion.id],
  );
  await staffUtils.audit(actorId(req), 'feature-suggestion.status', String(suggestion.id), `status=${status} title=${suggestion.title}`);
  await syncFeatureEmbedRest({ ...suggestion, status });
  return res.redirect('/staff/suggestions?saved=1');
});

app.post('/staff/suggestions/:id/delete', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).send('Database unavailable.');
  const suggestion = await featureSuggestions.getFeatureSuggestion(parseInt(req.params.id, 10));
  if (!suggestion) return res.status(404).send('Feature suggestion not found.');
  // Best effort: strip the vote buttons / content from every posted
  // copy first, so deleting spam does not leave it voting in servers.
  const posts = await featureSuggestions.getFeatureSuggestionPosts(suggestion.id);
  for (const post of posts) {
    await discordApi.patch(`/channels/${post.channelId}/messages/${post.messageId}`, {
      embeds: [{
        title: '💡 Feature idea removed',
        description: 'This feature suggestion was removed by the bot team.',
        color: 0xed4245,
      }],
      components: [],
    }, { headers: botHeaders() }).catch(() => {});
  }
  await db.query('DELETE FROM feature_suggestion_posts WHERE suggestion_id = ?', [suggestion.id]);
  await db.query('DELETE FROM feature_suggestion_votes WHERE suggestion_id = ?', [suggestion.id]);
  await db.query('DELETE FROM feature_suggestions WHERE id = ?', [suggestion.id]);
  await staffUtils.audit(actorId(req), 'feature-suggestion.delete', String(suggestion.id), `title=${suggestion.title} posts=${posts.length}`);
  return res.redirect('/staff/suggestions?saved=1');
});

// "Name (id)" -> "Name"; "id (unknown user)" -> null (unresolved), so the
// caller falls back to the numeric ID. userLabels.js documents both forms.
function transcriptLabelName(label, id) {
  if (!label) return null;
  const suffix = ` (${id})`;
  if (label.endsWith(suffix)) return label.slice(0, -suffix.length) || null;
  return null;
}

// Strip anything illegal in a filename (Windows/macOS/Linux) plus control
// characters, collapse whitespace, cap at 32 characters. Falls back to
// `fallback` (the numeric user ID) when nothing safe is left.
function safeFilenamePart(name, fallback) {
  // eslint-disable-next-line no-control-regex -- stripping control chars is the point
  let s = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim().replace(/^[.\s]+/, '').replace(/[. ]+$/, '');
  if (!s) s = String(fallback || '');
  if (s.length > 32) s = s.slice(0, 32).trim().replace(/[. ]+$/, '');
  return s || 'transcript';
}

// --- Bot tracking (staff) ------------------------------------------------------
// Settings are per-guild (guild_settings.bot_*); the page lists the guilds
// the bot is in and lets staff review flags for one guild at a time.
const botTracker = require('./utils/botTracker');

async function botGuilds() {
  try {
    const r = await discordApi.get('/users/@me/guilds', { headers: botHeaders() });
    return r.data || [];
  } catch { return []; }
}

app.get('/staff/bottracking', requireStaff, async (req, res) => {
  const guilds = await botGuilds();
  const guildId = req.query.guild || guilds[0]?.id || '';
  let flags = [];
  let stats = [];
  let botSettings = null;
  if (db.isEnabled() && guildId) {
    flags = await botTracker.getRecentFlags(guildId, 50) || [];
    stats = await botTracker.getJoinStats(guildId, 7) || [];
    botSettings = await getGuildSettings(guildId);
  }
  const raid = guildId ? botTracker.raidWatchStatus(guildId) : null;
  res.render('staff', { user: req.session.user, section: 'bottracking', data: { guilds, guildId, flags, stats, botSettings, raid, defaults: botTracker.botTrackingConfig() }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.get('/api/staff/botflags', requireStaff, async (req, res) => {
  const guildId = req.query.guild || '';
  const status = ['open', 'reviewed', 'cleared'].includes(req.query.status) ? req.query.status : null;
  if (!guildId) return res.json({ flags: [], stats: [] });
  const flags = await botTracker.getRecentFlags(guildId, 50, status) || [];
  const stats = await botTracker.getJoinStats(guildId, 7) || [];
  res.json({ flags, stats, raid: botTracker.raidWatchStatus(guildId) });
});

app.post('/api/staff/botflags/:id/clear', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(500).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM bot_flags WHERE id = ?', [req.params.id]) || [];
  const flag = rows[0];
  if (!flag) return res.status(404).json({ error: 'Flag not found.' });
  await db.query("UPDATE bot_flags SET status = 'reviewed', reviewed_by = ? WHERE id = ?", [actorId(req), flag.id]);
  await staffUtils.audit(actorId(req), 'botflag.clear', String(flag.user_id), `flag #${flag.id} score ${flag.score}`);
  res.json({ ok: true });
});

async function botFlagAction(req, res, action) {
  if (!db.isEnabled()) return res.status(500).json({ error: 'Database unavailable.' });
  const rows = await db.query('SELECT * FROM bot_flags WHERE id = ?', [req.params.id]) || [];
  const flag = rows[0];
  if (!flag) return res.status(404).json({ error: 'Flag not found.' });
  try {
    if (action === 'kick') await discordApi.delete(`/guilds/${flag.guild_id}/members/${flag.user_id}`, { headers: botHeaders() });
    else await discordApi.put(`/guilds/${flag.guild_id}/bans/${flag.user_id}`, { delete_message_days: 0, reason: `Bot tracking: suspicion score ${flag.score}` }, { headers: botHeaders() });
  } catch (err) {
    return res.status(500).json({ error: `Discord ${action} failed: ${err.response?.data?.message || err.message}` });
  }
  await db.query("UPDATE bot_flags SET status = 'reviewed', action_taken = ?, reviewed_by = ? WHERE id = ?", [action, actorId(req), flag.id]);
  await staffUtils.audit(actorId(req), `botflag.${action}`, String(flag.user_id), `flag #${flag.id} score ${flag.score}`);
  res.json({ ok: true });
}
app.post('/api/staff/botflags/:id/kick', requireStaffWrite, (req, res) => botFlagAction(req, res, 'kick'));
app.post('/api/staff/botflags/:id/ban', requireStaffWrite, (req, res) => botFlagAction(req, res, 'ban'));

app.post('/api/staff/bottracking/settings', requireStaffWrite, async (req, res) => {
  const { guildId, threshold, autoAction, suspectRoleId } = req.body || {};
  if (!guildId) return res.status(400).json({ error: 'guildId is required.' });
  if (threshold != null && (threshold < 0 || threshold > 100)) return res.status(400).json({ error: 'Threshold must be 0–100.' });
  if (autoAction && !['flag', 'kick', 'ban'].includes(autoAction)) return res.status(400).json({ error: 'autoAction must be flag, kick, or ban.' });
  const saved = await setGuildSettings(guildId, {
    botThreshold: threshold == null || threshold === '' ? null : parseInt(threshold, 10),
    botAutoAction: autoAction || 'flag',
    botSuspectRoleId: suspectRoleId || '',
  });
  if (!saved.saved) return res.status(500).json({ error: 'Database unavailable — settings kept in memory only.' });
  await staffUtils.audit(actorId(req), 'bottracking.settings', guildId, `threshold=${threshold} action=${autoAction}`);
  res.json({ ok: true });
});

// Plain-POST fallback for the bot-tracking settings form (no-JS browsers):
// same save as the API above, then back to the page with ?saved=1.
app.post('/staff/bottracking/settings', requireStaffWrite, async (req, res) => {
  const { guildId, threshold, autoAction, suspectRoleId } = req.body || {};
  if (!guildId) return res.redirect('/staff/bottracking?saved=0');
  await setGuildSettings(guildId, {
    botThreshold: threshold == null || threshold === '' ? null : parseInt(threshold, 10),
    botAutoAction: ['flag', 'kick', 'ban'].includes(autoAction) ? autoAction : 'flag',
    botSuspectRoleId: suspectRoleId || '',
  });
  await staffUtils.audit(actorId(req), 'bottracking.settings', guildId, `threshold=${threshold} action=${autoAction} (form POST)`);
  res.redirect(`/staff/bottracking?guild=${encodeURIComponent(guildId)}&saved=1`);
});


// --- 1.9.x APIs: welcome-DM test, tempban cancel, rules, lottery ----------------
// Welcome DM test (1.9.3): DM the requesting admin a rendered preview.
app.post('/api/guilds/:id/welcome-dm-test', requireAuth, requireGuildAccess, async (req, res) => {
  const settings = await getGuildSettings(req.params.id);
  const template = settings.welcomeDmMessage || '';
  if (!template) return res.status(400).json({ error: 'Set a welcome DM message first.' });
  const admin = req.session.user;
  const guildName = req.guildMeta?.name || 'your server';
  const text = template.replaceAll('{user}', `<@${admin.id}>`).replaceAll('{username}', admin.username).replaceAll('{server}', guildName);
  try {
    const { infoEmbed } = require('./utils/embeds');
    const dm = await discordApi.post('/users/@me/channels', { recipient_id: admin.id }, { headers: botHeaders() });
    await discordApi.post(`/channels/${dm.data.id}/messages`, { embeds: [infoEmbed('Welcome DM preview', text).toJSON()] }, { headers: botHeaders() });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: `Could not DM you (DMs may be closed): ${err.response?.data?.message || err.message}` });
  }
});

// Tempban cancel (1.9.1): unban via Discord REST, then mark the row cancelled.
app.post('/api/guilds/:id/tempbans/:userId/cancel', requireAuth, requireGuildAccess, async (req, res) => {
  const { cancelTempban } = require('./utils/tempban');
  await discordApi.delete(`/guilds/${req.params.id}/bans/${req.params.userId}`, { headers: botHeaders() }).catch(() => {});
  const cancelled = await cancelTempban(req.params.id, req.params.userId).catch(() => false);
  if (!cancelled) return res.status(404).json({ error: 'No active tempban for that user.' });
  res.json({ ok: true });
});

// Server rules (1.9.5): read + save/post (posts via Discord REST, edits in place).
app.get('/api/guilds/:id/rules', requireAuth, requireGuildAccess, async (req, res) => {
  const { getRules } = require('./utils/serverRules');
  res.json(await getRules(req.params.id).catch(() => null) || {});
});
app.post('/api/guilds/:id/rules', requireAuth, requireGuildAccess, async (req, res) => {
  const { title, content, channelId } = req.body || {};
  if (!title || !content || !channelId) return res.status(400).json({ error: 'Title, rules text, and channel are required.' });
  const { formatRulesEmbed, getRules, saveRules } = require('./utils/serverRules');
  const existing = await getRules(req.params.id).catch(() => null);
  const embed = formatRulesEmbed(title, content).toJSON();
  let messageId = existing?.message_id || null;
  try {
    if (messageId && existing.channel_id === channelId) {
      await discordApi.patch(`/channels/${channelId}/messages/${messageId}`, { embeds: [embed] }, { headers: botHeaders() });
    } else {
      const posted = await discordApi.post(`/channels/${channelId}/messages`, { embeds: [embed] }, { headers: botHeaders() });
      messageId = posted.data.id;
    }
  } catch (err) {
    return res.status(500).json({ error: `Could not post the rules: ${err.response?.data?.message || err.message}` });
  }
  const saved = await saveRules(req.params.id, { title, content, channelId, messageId }).catch(() => false);
  if (!saved) return res.status(503).json({ error: 'Rules posted, but the database is unavailable so they were not saved.' });
  res.json({ ok: true, messageId });
});

// Lottery status (1.9.4): jackpot, tickets sold, next draw, recent draws.
app.get('/api/guilds/:id/lottery', requireAuth, requireGuildAccess, async (req, res) => {
  const lottery = require('./utils/lottery');
  const weekStart = lottery.formatWeekStart(new Date());
  const sold = await db.query('SELECT COUNT(*) AS n FROM lottery_tickets WHERE guild_id = ? AND week_start = ?', [req.params.id, weekStart]) || [];
  const draws = await db.query('SELECT * FROM lottery_draws WHERE guild_id = ? ORDER BY drawn_at DESC LIMIT 10', [req.params.id]) || [];
  res.json({
    weekStart,
    ticketsSold: sold[0]?.n || 0,
    jackpot: await lottery.jackpotForWeek(req.params.id, weekStart).catch(() => 0),
    nextDraw: lottery.nextDrawDate(new Date()).toISOString(),
    draws,
  });
});

// --- Anti-nuke staff page (1.9.6) ------------------------------------------------
app.get('/staff/antinuke', requireStaff, async (req, res) => {
  const guilds = await botGuilds();
  const guildId = req.query.guild || guilds[0]?.id || '';
  let events = [];
  let antinukeSettings = null;
  if (db.isEnabled() && guildId) {
    events = await db.query('SELECT * FROM antinuke_events WHERE guild_id = ? ORDER BY created_at DESC LIMIT 50', [guildId]) || [];
    antinukeSettings = await getGuildSettings(guildId);
  }
  res.render('staff', { user: req.session.user, section: 'antinuke', data: { guilds, guildId, events, antinukeSettings }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// L-11: validate the anti-nuke log channel and whitelist roles against
// the guild's real channel/role lists (the per-guild settings route does
// this; the staff route used to store any string verbatim, so the values
// could never match anything). Returns { error } or the cleaned values.
async function validateAntinukeTargets(guildId, body) {
  const { logChannelId, whitelistRoles } = body || {};
  let channels;
  let roles;
  try {
    ({ channels, roles } = await guildChannelsRoles(guildId));
  } catch {
    return { error: "Could not verify the server's channels and roles — Discord is unreachable, try again." };
  }
  const channelIds = new Set(channels.map((c) => c.id));
  const roleIds = new Set(roles.map((r) => r.id));
  const cleanLog = logChannelId ? String(logChannelId) : '';
  if (cleanLog !== '' && !channelIds.has(cleanLog)) return { error: `Log channel ${cleanLog} does not exist in this server.` };
  const list = Array.isArray(whitelistRoles) ? whitelistRoles : (whitelistRoles ? [whitelistRoles] : []);
  const cleanRoles = list.map((r) => String(r));
  const bad = cleanRoles.filter((r) => !roleIds.has(r));
  if (bad.length) return { error: `Unknown role(s): ${bad.join(', ')} — they do not exist in this server.` };
  return { logChannelId: cleanLog, whitelistRoles: cleanRoles };
}

app.post('/api/staff/antinuke/settings', requireStaffWrite, async (req, res) => {
  const { guildId, enabled, action, threshold } = req.body || {};
  if (!guildId) return res.status(400).json({ error: 'guildId is required.' });
  if (action && !['kick', 'ban', 'lockdown'].includes(action)) return res.status(400).json({ error: 'action must be kick, ban, or lockdown.' });
  if (threshold != null && (threshold < 1 || threshold > 20)) return res.status(400).json({ error: 'Threshold must be 1–20.' });
  const validated = await validateAntinukeTargets(guildId, req.body || {});
  if (validated.error) return res.status(400).json({ error: validated.error });
  const saved = await setGuildSettings(guildId, {
    antinukeEnabled: enabled === true || enabled === 'true',
    antinukeAction: action || 'kick',
    antinukeThreshold: threshold == null || threshold === '' ? 5 : parseInt(threshold, 10),
    antinukeLogChannelId: validated.logChannelId,
    antinukeWhitelistRoles: validated.whitelistRoles,
  });
  if (!saved.saved) return res.status(500).json({ error: 'Database unavailable — settings kept in memory only.' });
  await staffUtils.audit(actorId(req), 'antinuke.settings', guildId, `enabled=${enabled} action=${action} threshold=${threshold}`);
  res.json({ ok: true });
});

// Plain-POST fallback for the anti-nuke settings form (no-JS browsers).
app.post('/staff/antinuke/settings', requireStaffWrite, async (req, res) => {
  const { guildId, enabled, action, threshold } = req.body || {};
  if (!guildId) return res.redirect('/staff/antinuke?saved=0');
  // L-11: same validation as the API route above — an invalid channel or
  // role redirects back without saving (and without a false ?saved=1).
  const validated = await validateAntinukeTargets(guildId, req.body || {});
  if (validated.error) return res.redirect(`/staff/antinuke?guild=${encodeURIComponent(guildId)}`);
  await setGuildSettings(guildId, {
    antinukeEnabled: enabled === 'true' || enabled === 'on',
    antinukeAction: ['kick', 'ban', 'lockdown'].includes(action) ? action : 'kick',
    antinukeThreshold: threshold ? parseInt(threshold, 10) : 5,
    antinukeLogChannelId: validated.logChannelId,
    antinukeWhitelistRoles: validated.whitelistRoles,
  });
  await staffUtils.audit(actorId(req), 'antinuke.settings', guildId, `enabled=${enabled} action=${action} (form POST)`);
  res.redirect(`/staff/antinuke?guild=${encodeURIComponent(guildId)}&saved=1`);
});

// --- Staff JSON endpoints for the client-side JS layer --------------------------
// (live refresh without full-page reloads; same data as the server-rendered pages)
app.get('/api/staff/overview', requireStaff, async (req, res) => {
  const data = { guilds: 0, errors24h: 0, presence: null, commandsUsed: 0, joinsToday: 0, flaggedToday: 0 };
  if (db.isEnabled()) {
    try {
      const g = await discordApi.get('/users/@me/guilds', { headers: botHeaders() });
      data.guilds = (g.data || []).length;
    } catch {}
    const e = await db.query("SELECT COUNT(*) AS n FROM error_logs WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)") || [];
    data.errors24h = e[0]?.n || 0;
    const p = await db.query('SELECT current_text, current_type, updated_at FROM presence_state ORDER BY id DESC LIMIT 1') || [];
    data.presence = p[0] || null;
    const c = await db.query('SELECT SUM(commands_used) AS n FROM guild_stats') || [];
    data.commandsUsed = c[0]?.n || 0;
    const j = await db.query('SELECT SUM(total_joins) AS t, SUM(flagged_joins) AS f FROM bot_join_stats WHERE date = CURDATE()') || [];
    data.joinsToday = j[0]?.t || 0;
    data.flaggedToday = j[0]?.f || 0;
  }
  res.json(data);
});

app.get('/api/staff/errors', requireStaff, async (req, res) => {
  if (!db.isEnabled()) return res.json({ errors: [] });
  const { level, command } = req.query;
  const where = [];
  const params = [];
  if (level && ['error', 'warn', 'info'].includes(level)) { where.push('level = ?'); params.push(level); }
  if (command) { where.push('command_name = ?'); params.push(command); }
  const rows = await db.query(
    `SELECT id, level, shard_id, guild_id, command_name, user_id, message, created_at, resolved FROM error_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 100`,
    params) || [];
  res.json({ errors: rows });
});

app.get('/api/staff/backups', requireStaff, async (req, res) => {
  const logs = db.isEnabled() ? (await db.query('SELECT * FROM backup_logs ORDER BY id DESC LIMIT 30') || []) : [];
  let files = [];
  try {
    files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.sql.gz')).map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, size: st.size, mtime: st.mtime };
    }).sort((a, b) => b.mtime - a.mtime);
  } catch {}
  res.json({ logs, files, retentionDays: retentionDays(), scheduleTime: (config.backups?.time || '03:00') });
});

app.get('/api/guilds/:id/invites', requireAuth, requireGuildAccess, async (req, res) => {
  if (!db.isEnabled()) return res.json({ leaderboard: [], stats: [] });
  const leaderboard = await db.query('SELECT user_id, total_invites, valid_invites, leaves, fake_invites FROM user_invites WHERE guild_id = ? ORDER BY valid_invites DESC, total_invites DESC LIMIT 10', [req.params.id]) || [];
  const stats = await db.query('SELECT user_id, total_invites, valid_invites, leaves, fake_invites, updated_at FROM user_invites WHERE guild_id = ? ORDER BY valid_invites DESC LIMIT 50', [req.params.id]) || [];
  res.json({ leaderboard, stats });
});

app.get('/staff/broadcast', requireOwner, async (req, res) => {
  let guilds;
  try {
    const r = await discordApi.get('/users/@me/guilds', { headers: botHeaders() });
    guilds = r.data;
  } catch { guilds = []; }
  res.render('staff', { user: req.session.user, section: 'broadcast', data: { guilds }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// Blacklists (2.2.29): global server/user blacklists. Staff can view;
// writes are admin-only (Discord owner or local admin) — blacklisting a
// server makes the bot leave it (60s sweep) and refuse re-joins, and a
// blacklisted user gets no command responses anywhere. Same tables the
// /owner blacklist-* commands use.
app.get('/staff/blacklist', requireStaff, async (req, res) => {
  const { guilds, users } = db.isEnabled() ? await blacklist.listBlacklists() : { guilds: [], users: [] };
  // Best-effort server names for guilds the bot is still in (a blacklisted
  // guild it already left won't resolve — the ID still shows).
  let botGuilds;
  try {
    botGuilds = (await discordApi.get('/users/@me/guilds', { headers: botHeaders() })).data || [];
  } catch { botGuilds = []; }
  const nameById = new Map(botGuilds.map((g) => [g.id, g.name]));
  const guildRows = guilds.map((g) => ({ ...g, name: nameById.get(String(g.guild_id)) || null, botPresent: nameById.has(String(g.guild_id)) }));
  res.render('staff', { user: req.session.user, section: 'blacklist', data: { guilds: guildRows, users }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

app.post('/api/staff/blacklist', requireAdmin, async (req, res) => {
  const { type, id, reason } = req.body || {};
  const result = await blacklist.addBlacklist(type, String(id || '').trim(), reason, actorId(req));
  if (!result.ok) return res.status(400).json({ error: result.error });
  await staffUtils.audit(actorId(req), 'blacklist.add', String(id), `type=${type}${reason ? ` reason=${String(reason).slice(0, 200)}` : ''}`).catch(() => {});
  res.json({ ok: true });
});

app.delete('/api/staff/blacklist/:type/:id', requireAdmin, async (req, res) => {
  const result = await blacklist.removeBlacklist(req.params.type, req.params.id);
  if (!result.ok) return res.status(400).json({ error: result.error });
  await staffUtils.audit(actorId(req), 'blacklist.remove', req.params.id, `type=${req.params.type}`).catch(() => {});
  res.json({ ok: true, removed: result.removed });
});

app.post('/api/staff/commands', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { commandName, enabled } = req.body || {};
  if (!COMMAND_CATALOG.some((c) => c.name === commandName)) return res.status(400).json({ error: 'Unknown command.' });
  await setToggle('command_toggles', commandName, '', Boolean(enabled), actorId(req));
  await staffUtils.audit(actorId(req), 'command.toggle', commandName, `global enabled=${Boolean(enabled)}`);
  res.json({ ok: true });
});

app.post('/api/staff/features', requireStaffWrite, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const { feature, enabled } = req.body || {};
  if (!FEATURES.includes(feature)) return res.status(400).json({ error: 'Unknown feature.' });
  await setToggle('feature_toggles', feature, '', Boolean(enabled), actorId(req));
  await staffUtils.audit(actorId(req), 'feature.toggle', feature, `global enabled=${Boolean(enabled)}`);
  res.json({ ok: true });
});

app.post('/api/staff/users', requireOwner, async (req, res) => {
  const { userId, role } = req.body || {};
  if (!/^\d{17,20}$/.test(userId || '')) return res.status(400).json({ error: 'Enter a valid Discord user ID (17–20 digits).' });
  if (!['admin', 'staff'].includes(role)) return res.status(400).json({ error: 'Role must be admin or staff.' });
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await staffUtils.addStaff(req.session.user.id, userId, role);
  res.json({ ok: true });
});

app.delete('/api/staff/users/:userId', requireOwner, async (req, res) => {
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  await staffUtils.removeStaff(req.session.user.id, req.params.userId);
  res.json({ ok: true });
});

// Broadcast (owner only): one guild + channel, or every guild by channel NAME.
// Confirm step: the form requires a typed confirmation checkbox.
app.post('/api/staff/broadcast', requireOwner, async (req, res) => {
  const { guildId, channelId, channelName, title, body, confirm } = req.body || {};
  if (confirm !== true && confirm !== 'true') return res.status(400).json({ error: 'Confirm the broadcast first.' });
  if (!title || !body) return res.status(400).json({ error: 'Title and message are required.' });
  if (!db.isEnabled()) return res.status(503).json({ error: 'Database unavailable.' });
  const embed = { title: title.slice(0, 256), description: body.slice(0, 4000), color: 0x5865f2, timestamp: new Date().toISOString(), footer: { text: 'Oracle Raven announcement' } };
  const targets = [];
  try {
    if (guildId) {
      if (!channelId) return res.status(400).json({ error: 'Pick a channel for the chosen server.' });
      targets.push(channelId);
    } else {
      if (!channelName) return res.status(400).json({ error: 'Pick a channel name to broadcast to all servers.' });
      const guilds = (await discordApi.get('/users/@me/guilds', { headers: botHeaders() })).data;
      for (const g of guilds) {
        const chans = (await discordApi.get(`/guilds/${g.id}/channels`, { headers: botHeaders() })).data;
        const match = chans.find((c) => c.type === 0 && c.name === channelName);
        if (match) targets.push(match.id);
        await new Promise((r) => setTimeout(r, 150)); // rate-limit friendly
      }
    }
    let sent = 0;
    for (const chId of targets) {
      try {
        await discordApi.post(`/channels/${chId}/messages`, { embeds: [embed] }, { headers: botHeaders() });
        sent++;
      } catch (e) { console.warn(`[staff] broadcast to ${chId} failed:`, e.response?.data?.message || e.message); }
      await new Promise((r) => setTimeout(r, 300));
    }
    await db.query('INSERT INTO broadcasts (actor_id, guild_id, channel_id, channel_name, title, body) VALUES (?, ?, ?, ?, ?, ?)',
      [req.session.user.id, guildId || null, channelId || null, channelName || null, title, body]);
    await staffUtils.audit(req.session.user.id, 'broadcast', guildId || 'all', `sent to ${sent}/${targets.length} channels`);
    res.json({ ok: true, sent, attempted: targets.length });
  } catch (e) {
    console.error('[staff] broadcast failed:', e.message);
    res.status(500).json({ error: 'Broadcast failed — check the bot token and permissions.' });
  }
});

// Embed Creator (1.15.26, staff-only): compose a Discord embed in the
// dashboard and send it to one text channel. Same gating as the other
// staff APIs (requireStaff = owner + approved staff). Sends through the
// dashboard's own axios client + bot token — no second bot client.
app.get('/staff/embed-creator', requireStaff, async (req, res) => {
  let guilds;
  try {
    const r = await discordApi.get('/users/@me/guilds', { headers: botHeaders() });
    guilds = r.data;
  } catch { guilds = []; }
  res.render('staff', { user: req.session.user, section: 'embed-creator', data: { guilds }, isStaff: true, inviteUrl: inviteUrl(), saved: req.query.saved === '1' });
});

// Text channels of one guild, for the creator's channel picker.
app.get('/api/staff/guilds/:id/channels', requireStaff, async (req, res) => {
  const { channels } = await guildChannelsRoles(req.params.id).catch(() => ({ channels: [] }));
  const text = channels
    .filter((c) => c.type === 0)
    .map((c) => ({ id: c.id, name: c.name, position: c.position ?? 0 }))
    .sort((a, b) => a.position - b.position);
  res.json({ channels: text });
});

app.post('/api/staff/embed-creator', requireStaffWrite, async (req, res) => {
  const { guildId, channelId } = req.body || {};
  if (!guildId || !/^\d{17,20}$/.test(String(guildId))) return res.status(400).json({ error: 'Pick a server.' });
  if (!channelId || !/^\d{17,20}$/.test(String(channelId))) return res.status(400).json({ error: 'Pick a text channel.' });
  let payload;
  try {
    payload = require('./utils/embedBuilder').buildEmbed(req.body || {});
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  // The channel must be a real text channel in the chosen guild — the
  // picker only offers those, but the id comes from the client, so verify.
  const { channels } = await guildChannelsRoles(guildId).catch(() => ({ channels: [] }));
  const channel = channels.find((c) => c.id === channelId && c.type === 0);
  if (!channel) return res.status(400).json({ error: 'That channel does not exist in this server (or is not a text channel).' });
  try {
    const msg = await discordApi.post(`/channels/${channelId}/messages`, payload, { headers: botHeaders() });
    // H-16: actorId(req), not req.session.user.id — handleLocalLogin
    // deletes req.session.user, so the old call threw TypeError for local
    // staff/admin AFTER the message was posted (user retried, duplicates,
    // no audit row). The audit is best-effort so a logging failure can
    // never turn a successful send into a 400 either.
    await trackSentEmbed(guildId, channelId, msg.data.id, req.body, actorId(req));
    await staffUtils.audit(actorId(req), 'embed.send', channelId, `guild=${guildId} msg=${msg.data.id} title=${payload.embeds[0].title || '(no title)'}`).catch(() => {});
    res.json({ ok: true, messageId: msg.data.id, channelId, channelName: channel.name });
  } catch (e) {
    const detail = e.response?.data?.message || e.message;
    const status = e.response?.status === 403 ? 403 : 400;
    res.status(status).json({ error: `Discord refused the send: ${detail}` });
  }
});

// Error handler: log 500s through the central error logger.
// Express 5 forwards rejected promises from async handlers here (in v4
// they were unhandled rejections), so a handler that already sent a
// response and then throws can land here with headers sent — never try to
// send a second response for those; hand the error back instead.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  errorLogger.log({ level: 'error', message: `Dashboard ${req.method} ${req.path} failed: ${err.message}`, stack: err.stack, context: { path: req.path, method: req.method } });
  res.status(500).send('Something went wrong — the error was logged for staff.');
});

// --- Start -----------------------------------------------------------------------
// Express 5 passes listen errors (e.g. EADDRINUSE) to this callback
// instead of throwing them as v4 did — check the argument, or a port
// clash would silently leave the dashboard not listening.
(async () => {
  await db.initDatabase();
  issueSetupToken();
  app.listen(PORT, (err) => {
    if (err) throw err;
    console.log(`[dashboard] Running at http://localhost:${PORT}`);
    console.log(`[dashboard] OAuth redirect URI must be: ${REDIRECT_URI}`);
  });
})();
