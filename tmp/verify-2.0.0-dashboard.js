// Verify script for the 2.0.0 dashboard auth-hardening + settings-saves
// batch (H-15, H-16, H-17, H-19, M-13, M-14, M-15, M-16, M-17, M-19,
// L-03, L-10, L-11, L-12, L-13, L-14).
//
// Run from the worktree root:  node tmp/verify-2.0.0-dashboard.js
// No live server, Discord, or MySQL needed: pure helpers are exercised
// directly, the settings setters run against a stubbed db module, and
// route wiring is asserted against the dashboard source. A live server
// is still needed to confirm the end-to-end flows (see the report).
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const dashSrc = fs.readFileSync(path.join(ROOT, 'src/dashboard.js'), 'utf8');

let passed = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed += 1; console.log(`  ok  ${name}`); })
    .catch((err) => { console.error(`FAIL  ${name}: ${err.message}`); process.exitCode = 1; });
}
const eq = (a, b, msg) => assert.equal(a, b, msg || `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

(async () => {
  console.log('== H-15 / M-17: socket-only local + address ==');
  const sec = require('../src/utils/dashboardSecurity');
  await check('isLocalRequest accepts a real loopback socket', () => {
    eq(sec.isLocalRequest({ socket: { remoteAddress: '127.0.0.1' } }), true);
    eq(sec.isLocalRequest({ socket: { remoteAddress: '::ffff:127.0.0.1' } }), true);
    eq(sec.isLocalRequest({ socket: { remoteAddress: '::1' } }), true);
  });
  await check('isLocalRequest rejects Host: localhost spoofing', () => {
    // Remote socket + spoofable headers — the old code passed this.
    const spoofed = {
      socket: { remoteAddress: '203.0.113.7' },
      ip: '127.0.0.1',
      hostname: 'localhost',
      headers: { host: 'localhost', 'x-forwarded-for': '127.0.0.1' },
    };
    eq(sec.isLocalRequest(spoofed), false);
  });
  await check('isLocalRequest rejects a remote socket with X-Forwarded-For: 127.0.0.1', () => {
    eq(sec.isLocalRequest({ socket: { remoteAddress: '198.51.100.23' }, ip: '127.0.0.1' }), false);
  });
  await check('clientSocketAddress normalises ::ffff: and never reads req.ip', () => {
    eq(sec.clientSocketAddress({ socket: { remoteAddress: '::ffff:203.0.113.7' }, ip: '127.0.0.1' }), '203.0.113.7');
    eq(sec.clientSocketAddress({ socket: {} }), '');
  });

  console.log('== M-16: CSRF middleware ==');
  const mockRes = () => {
    const res = { statusCode: null, body: null, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, send(t) { this.body = t; return this; } };
    return res;
  };
  await check('CSRF passes a matching header token', () => {
    let next = false;
    sec.requireCsrf(
      { method: 'POST', path: '/api/guilds/1/settings', session: { csrfToken: 'tok' }, get: () => 'tok', body: {}, is: () => false },
      mockRes(), () => { next = true; });
    eq(next, true);
  });
  await check('CSRF passes a matching _csrf body field', () => {
    let next = false;
    sec.requireCsrf(
      { method: 'POST', path: '/login/local', session: { csrfToken: 'tok' }, get: () => undefined, body: { _csrf: 'tok' }, is: () => false },
      mockRes(), () => { next = true; });
    eq(next, true);
  });
  await check('CSRF rejects a missing token with 403 JSON on /api/*', () => {
    const res = mockRes();
    let next = false;
    sec.requireCsrf(
      { method: 'POST', path: '/api/staff/backup-now', session: { csrfToken: 'tok' }, get: () => undefined, body: {}, is: () => false },
      res, () => { next = true; });
    eq(next, false); eq(res.statusCode, 403); assert.match(res.body.error, /CSRF/);
  });
  await check('CSRF rejects a wrong token and lets GET through', () => {
    const res = mockRes();
    let next = false;
    sec.requireCsrf(
      { method: 'DELETE', path: '/api/x', session: { csrfToken: 'tok' }, get: () => 'nope', body: {}, is: () => false },
      res, () => { next = true; });
    eq(next, false); eq(res.statusCode, 403);
    sec.requireCsrf(
      { method: 'GET', path: '/servers', session: {}, get: () => undefined, body: {}, is: () => false },
      mockRes(), () => { next = true; });
    eq(next, true);
  });

  console.log('== M-15: OAuth state ==');
  await check('OAuth state verifies once, then is single-use; mismatch fails', () => {
    const req = { session: {} };
    const state = sec.newOAuthState(req);
    assert.equal(typeof state, 'string');
    eq(sec.verifyOAuthState(req, state), true);
    eq(sec.verifyOAuthState(req, state), false); // consumed
    const req2 = { session: {} };
    sec.newOAuthState(req2);
    eq(sec.verifyOAuthState(req2, 'attacker-state'), false);
    eq(sec.verifyOAuthState({ session: {} }, 'anything'), false);
  });

  console.log('== L-13: shard filter ==');
  await check("parseShardFilter ignores 'abc', keeps numbers", () => {
    eq(sec.parseShardFilter('abc'), null);
    eq(sec.parseShardFilter('3'), 3);
    eq(sec.parseShardFilter(''), null);
    eq(sec.parseShardFilter(undefined), null);
  });

  console.log('== M-14: setters report failure (stubbed db) ==');
  // The utils require ./config, which exits when config.json is absent
  // (this worktree has none) — stub it out for this process only.
  const Module = require('module');
  const origLoad = Module._load;
  const stubConfig = { database: {}, economy: {}, dashboard: {}, presence: { activities: [] }, streams: {}, steam: {}, staffUserIds: [] };
  Module._load = function (request, ...args) {
    if (request === './config' || request.endsWith('/utils/config')) return stubConfig;
    return origLoad.call(this, request, ...args);
  };
  const db = require('../src/utils/database');
  let queryCalls = 0;
  let detailedCalls = 0;
  let detailedError = null;
  db.isEnabled = () => true;
  db.query = async () => { queryCalls += 1; return []; };
  db.queryDetailed = async () => { detailedCalls += 1; return detailedError ? { rows: null, error: detailedError } : { rows: [], error: null }; };
  const guildSettings = require('../src/utils/guildSettings');
  const premiumSettings = require('../src/utils/premiumSettings');
  const automod = require('../src/utils/automod');
  const translate = require('../src/utils/translate');
  await check('setGuildSettings saved:true on success, saved:false + cache dropped on write error', async () => {
    detailedError = null;
    const ok = await guildSettings.setGuildSettings('111', { welcomeMessage: 'hi' });
    eq(ok.saved, true);
    const before = queryCalls;
    await guildSettings.getGuildSettings('111'); // cached: no new query
    eq(queryCalls, before);
    detailedError = { message: 'boom', code: 'ER_X' };
    const bad = await guildSettings.setGuildSettings('111', { welcomeMessage: 'hi2' });
    eq(bad.saved, false);
    await guildSettings.getGuildSettings('111'); // cache was dropped: re-reads
    assert.ok(queryCalls > before, 'expected a fresh DB read after the failed write');
    detailedError = null;
  });
  await check('setPremiumSettings saved:false on write error', async () => {
    detailedError = { message: 'boom' };
    eq((await premiumSettings.setPremiumSettings('111', { starboardThreshold: 5 })).saved, false);
    detailedError = null;
    eq((await premiumSettings.setPremiumSettings('111', { starboardThreshold: 5 })).saved, true);
  });
  await check('automod setSettings saved:false on write error', async () => {
    detailedError = { message: 'boom' };
    eq((await automod.setSettings('111', { spamMaxMessages: 9 })).saved, false);
    detailedError = null;
    eq((await automod.setSettings('111', { spamMaxMessages: 9 })).saved, true);
  });
  await check('saveTranslateSettings false on write error', async () => {
    detailedError = { message: 'boom' };
    eq(await translate.saveTranslateSettings('111', { channels: ['1'] }), false);
    detailedError = null;
    eq(await translate.saveTranslateSettings('111', { channels: ['1'] }), true);
  });
  Module._load = origLoad;

  console.log('== Route wiring (static assertions on src/dashboard.js) ==');
  await check('H-16: staff embed-creator audits via actorId(req)', () => {
    assert.ok(dashSrc.includes("await staffUtils.audit(actorId(req), 'embed.send'"));
    const staffEmbed = dashSrc.slice(dashSrc.indexOf("app.post('/api/staff/embed-creator'"));
    assert.ok(!staffEmbed.slice(0, staffEmbed.indexOf("});")).includes('req.session.user.id'), 'staff embed-creator still uses req.session.user.id');
  });
  await check('H-19: both backup downloads require owner', () => {
    assert.ok(dashSrc.includes("app.get('/staff/backups/download/:filename', requireOwner"));
    assert.ok(dashSrc.includes("app.get('/staff/serverbackups/download/:backupId', requireOwner"));
    assert.ok(!dashSrc.includes("app.get('/staff/backups/download/:filename', requireStaff"));
    assert.ok(!dashSrc.includes("app.get('/staff/serverbackups/download/:backupId', requireStaff"));
    assert.ok(dashSrc.includes("'backup.download'") && dashSrc.includes("'serverbackup.download'"));
  });
  await check('M-19: purge-all + replace restore are owner-gated; plain restore has a per-guild check', () => {
    assert.ok(dashSrc.includes('requireOwnerForPurgeAll'));
    assert.ok(dashSrc.includes('requireOwnerForReplaceRestore'));
    assert.ok(dashSrc.includes('Manage Guild permission for the server this backup belongs to'));
  });
  await check('M-15: login/discord sends state, callback verifies it and regenerates the session', () => {
    assert.ok(dashSrc.includes('state: newOAuthState(req)'));
    assert.ok(dashSrc.includes('verifyOAuthState(req, state)'));
    assert.ok(dashSrc.includes("req.session.regenerate((err) => {"));
  });
  await check('L-12: logout is POST-only', () => {
    assert.ok(!dashSrc.includes("app.get('/logout'"));
    assert.ok(dashSrc.includes("app.post('/logout'"));
  });
  await check('M-16/L-03: SameSite lax, CSP enabled, socket-keyed limiters', () => {
    assert.ok(dashSrc.includes("sameSite: 'lax'"));
    assert.ok(!dashSrc.includes('contentSecurityPolicy: false'));
    assert.ok(dashSrc.includes('keyGenerator: socketKeyGenerator'));
    assert.ok(dashSrc.includes('loginLimiter') && dashSrc.includes("app.post('/login/local', loginLimiter"));
    assert.ok(dashSrc.includes('setupLimiter'));
    assert.ok(dashSrc.includes('app.use(requireCsrf)'));
  });
  await check('M-13: rejected settings values return 400 naming them', () => {
    assert.ok(dashSrc.includes('Invalid value for: ${rejected.join'));
    assert.ok(dashSrc.includes("rejectOnce('warnThreshold')"));
    assert.ok(dashSrc.includes("rejectOnce('embedColor')"));
    assert.ok(dashSrc.includes("rejectOnce('logChannelId')"));
  });
  await check("L-14: serverStatsEnabled uses === true || === 'true'", () => {
    assert.ok(dashSrc.includes("patch.serverStatsEnabled = body.serverStatsEnabled === true || body.serverStatsEnabled === 'true'"));
    assert.ok(!dashSrc.includes('patch.serverStatsEnabled = Boolean('));
  });
  await check("L-10: '' for a log type means use-master (null)", () => {
    assert.ok(dashSrc.includes("else if (v === '') patch[t.key] = null;"));
  });
  await check('H-17: translate route preserves the channel list when no list is supplied', () => {
    assert.ok(dashSrc.includes("if ('channels' in body)"));
    assert.ok(dashSrc.includes("else if ('channelId' in body)"));
    assert.ok(dashSrc.includes('if (channelsPatch !== undefined) patch.channels = channelsPatch;'));
  });
  await check('L-11: anti-nuke targets are validated against the guild', () => {
    assert.ok(dashSrc.includes('validateAntinukeTargets'));
    assert.ok(dashSrc.includes('Unknown role(s):'));
    assert.ok(dashSrc.includes('does not exist in this server.`'));
  });
  await check('L-13: shard filter uses parseShardFilter', () => {
    assert.ok(dashSrc.includes('parseShardFilter(shard)'));
  });
  await check('M-17: local login lockout keys off the socket address', () => {
    const authSrc = fs.readFileSync(path.join(ROOT, 'src/utils/dashboardAuth.js'), 'utf8');
    assert.ok(authSrc.includes('clientSocketAddress(req)'));
    assert.ok(!authSrc.includes('req.ip ||'));
  });

  console.log('== Templates / client ==');
  await check('CSRF token reaches forms + fetch (meta, hidden fields, logout POST)', () => {
    const header = fs.readFileSync(path.join(ROOT, 'dashboard/views/partials/header.ejs'), 'utf8');
    assert.ok(header.includes('<meta name="csrf-token" content="<%= csrfToken %>">'));
    assert.ok(header.includes('<form method="post" action="/logout"'));
    assert.ok(!header.includes('<a href="/logout">'));
    assert.ok(!header.includes('onerror='));
    for (const f of ['login.ejs', 'settings.ejs', 'setup.ejs', 'staff.ejs']) {
      const t = fs.readFileSync(path.join(ROOT, 'dashboard/views', f), 'utf8');
      assert.ok(t.includes('name="_csrf"'), `${f} has no _csrf field`);
    }
    const appJs = fs.readFileSync(path.join(ROOT, 'dashboard/public/app.js'), 'utf8');
    assert.ok(appJs.includes("headers.set('X-CSRF-Token'"));
    assert.ok(appJs.includes('bindAvatarFallbacks'));
  });
  await check('CSP nonces on the inline page scripts', () => {
    for (const f of ['docs.ejs', 'settings.ejs', 'setup.ejs', 'staff.ejs']) {
      const t = fs.readFileSync(path.join(ROOT, 'dashboard/views', f), 'utf8');
      assert.ok(t.includes('<script nonce="<%= cspNonce %>">'), `${f} inline script has no nonce`);
    }
    assert.ok(!dashSrc.includes('contentSecurityPolicy: false'));
  });
  await check('H-17: translate form is a multi-select with a getAll handler', () => {
    const ejs = fs.readFileSync(path.join(ROOT, 'dashboard/views/settings.ejs'), 'utf8');
    assert.ok(ejs.includes('id="translate-form"'));
    assert.ok(ejs.includes('<select name="channels" multiple'));
    assert.ok(!ejs.includes('Watched channel (add more with /translate-setup)'));
    const js = fs.readFileSync(path.join(ROOT, 'dashboard/public/js/settings.js'), 'utf8');
    assert.ok(js.includes("'translate-form'"));
    assert.ok(js.includes("fd.getAll('channels')"));
  });
  await check('EJS templates still compile', () => {
    const ejs = require('ejs');
    for (const f of fs.readdirSync(path.join(ROOT, 'dashboard/views'))) {
      if (!f.endsWith('.ejs')) continue;
      ejs.compile(fs.readFileSync(path.join(ROOT, 'dashboard/views', f), 'utf8'), { filename: path.join(ROOT, 'dashboard/views', f) });
    }
    for (const f of fs.readdirSync(path.join(ROOT, 'dashboard/views/partials'))) {
      if (!f.endsWith('.ejs')) continue;
      ejs.compile(fs.readFileSync(path.join(ROOT, 'dashboard/views/partials', f), 'utf8'), { filename: path.join(ROOT, 'dashboard/views/partials', f) });
    }
  });

  console.log(`\n${passed} checks passed${process.exitCode ? ' (with FAILURES above)' : ''}.`);
})();
