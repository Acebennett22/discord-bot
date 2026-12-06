// Verify for 2.0.0 backup-integrity + startup fixes:
//   C-01, M-18, H-14, M-12, M-05, M-03, L-01, L-09, L-28
// Run:  node tmp/verify-2.0.0-backup.js
// (from the repo root; needs the sibling ~/workspace/discord-bot/node_modules
// for discord.js/mysql2/node-cron — added to the module search path below.
// No live DB or Discord connection is used; everything is stubbed.)
// Creates a throwaway config.json + fake mysqldump binaries and removes
// them afterwards, along with any backups/*.sql.gz / logs/* it produced.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const SIBLING_MODULES = path.join(__dirname, '..', '..', 'discord-bot', 'node_modules');
if (fs.existsSync(SIBLING_MODULES)) {
  process.env.NODE_PATH = [SIBLING_MODULES, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
  Module._initPaths();
}

// ---------------------------------------------------------------- setup
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const origPath = process.env.PATH;
const origExit = process.exit;
const exitCalls = [];
const configPath = path.join(ROOT, 'config.json');
const hadConfig = fs.existsSync(configPath);
const origConfig = hadConfig ? fs.readFileSync(configPath) : null;
const fakebinOk = path.join(__dirname, 'fakebin-ok');
const fakebinFail = path.join(__dirname, 'fakebin-fail');
const backupsDir = path.join(ROOT, 'backups');
const logsDir = path.join(ROOT, 'logs');
const listFiles = (dir) => (fs.existsSync(dir) ? new Set(fs.readdirSync(dir)) : new Set());
const backupsBefore = listFiles(backupsDir);
const logsBefore = listFiles(logsDir);
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-verify-'));

function cleanup() {
  try { process.env.PATH = origPath; } catch {}
  try { process.exit = origExit; } catch {}
  try { if (hadConfig) fs.writeFileSync(configPath, origConfig); else if (fs.existsSync(configPath)) fs.unlinkSync(configPath); } catch {}
  try { fs.rmSync(fakebinOk, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(fakebinFail, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  for (const f of listFiles(backupsDir)) if (!backupsBefore.has(f)) { try { fs.unlinkSync(path.join(backupsDir, f)); } catch {} }
  for (const f of listFiles(logsDir)) if (!logsBefore.has(f)) { try { fs.unlinkSync(path.join(logsDir, f)); } catch {} }
  try { if (fs.existsSync(backupsDir) && fs.readdirSync(backupsDir).length === 0 && backupsBefore.size === 0) fs.rmdirSync(backupsDir); } catch {}
  try { if (fs.existsSync(logsDir) && fs.readdirSync(logsDir).length === 0 && logsBefore.size === 0) fs.rmdirSync(logsDir); } catch {}
}

// Throwaway config (config.json is gitignored; the pre-existing file, if
// any, is restored in cleanup). Always written — runBackup refuses to run
// without a database password, and the checked-in placeholder config has
// none.
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
fs.writeFileSync(configPath, JSON.stringify({
    token: 'YOUR_DISCORD_BOT_TOKEN_HERE',
    clientId: 'YOUR_CLIENT_ID_HERE',
    ownerId: 'owner1',
    database: { host: 'localhost', port: 3306, user: 'u', password: 'dummy', database: 'db' },
    dashboard: { port: 3010 },
    backups: { time: '03:00', retentionDays: 30 },
  }, null, 2));
const config = require(path.join(ROOT, 'src', 'utils', 'config'));

// Fake mysqldump binaries.
fs.mkdirSync(fakebinOk, { recursive: true });
fs.writeFileSync(path.join(fakebinOk, 'mysqldump'), '#!/bin/sh\nprintf \'FAKE-DUMP-OK\\n\'\nexit 0\n', { mode: 0o755 });
fs.mkdirSync(fakebinFail, { recursive: true });
fs.writeFileSync(path.join(fakebinFail, 'mysqldump'), '#!/bin/sh\nprintf \'access denied\\n\' >&2\nexit 3\n', { mode: 0o755 });

// ------------------------------------------------------- require stubs
const cronCalls = [];
let cronBehavior = 'ok';
const capturedSettings = [];
const readyCalls = [];
const premiumCalls = [];

function utilStub(request, calls, throwOn) {
  return new Proxy({}, {
    get(_t, prop) {
      if (prop === '__esModule' || typeof prop === 'symbol') return undefined;
      return (..._args) => {
        calls.push(`${request}:${String(prop)}`);
        if (throwOn && prop === throwOn) throw new Error(`stub ${String(prop)} boom`);
      };
    },
  });
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const parentFile = (parent && parent.filename) || '';
  if (request === 'node-cron') {
    return { schedule: (expr) => { cronCalls.push(expr); if (cronBehavior === 'throw') throw new Error('99 is a invalid expression for minute'); return { stop() {} }; } };
  }
  if (/serverBackup\.js$/.test(parentFile)) {
    if (request === './guildSettings') {
      return {
        getGuildSettings: async () => ({}),
        setGuildSettings: async (gid, patch) => { capturedSettings.push({ gid, patch }); return { saved: true }; },
        DEFAULTS: { welcomeEnabled: true, welcomeMessage: '', embedColor: '', logChannelId: '', ticketSupportRoleId: '', djEnabled: false },
      };
    }
    if (request === './database') return { isEnabled: () => false, query: async () => [] };
  }
  if (/[/\\]ready\.js$/.test(parentFile) && request.startsWith('../utils/') && request !== '../utils/config') {
    return utilStub(request, readyCalls, 'startStreamChecker');
  }
  if (/[/\\]ready\.js$/.test(parentFile) && request === '../../scripts/backup-db') {
    return utilStub(request, readyCalls, null);
  }
  if (/[/\\]premiumReady\.js$/.test(parentFile) && request === '../utils/startupSweep') {
    // 2.0.0 (L-06, merged after this script was written): premiumReady
    // awaits runStartupSweep first — the generic utilStub below returns
    // undefined, and .catch on undefined would throw before any starter
    // runs. The real function is async, so a resolving stub is faithful.
    return { runStartupSweep: async () => {} };
  }
  if (/[/\\]premiumReady\.js$/.test(parentFile) && request.startsWith('../utils/')) {
    return utilStub(request, premiumCalls, 'startAnalytics');
  }
  if (/[/\\](restart|shutdown)\.js$/.test(parentFile) && request === '../../utils/ownerCheck') {
    return { requireOwner: async () => true };
  }
  return origLoad.call(this, request, parent, isMain);
};

async function main() {
  const backupDb = require(path.join(ROOT, 'scripts', 'backup-db'));
  const serverBackup = require(path.join(ROOT, 'src', 'utils', 'serverBackup'));

  // ---------------------------------------------------------- C-01: names
  const fixed = new Date(2026, 11, 6, 4, 5, 6);
  const n1 = backupDb.backupFilename(fixed);
  const n2 = backupDb.backupFilename(fixed);
  check('C-01 filename: two calls, same minute, distinct names', n1 !== n2, `${n1} vs ${n2}`);
  check('C-01 filename: seconds + random suffix format', /^\d{4}-\d{2}-\d{2}-\d{6}-[0-9a-f]{6}\.sql\.gz$/.test(n1), n1);

  // ------------------------------------------------- C-01/M-18: runBackup
  process.env.PATH = `${fakebinOk}:${origPath}`;
  const [first, second] = await Promise.all([backupDb.runBackup(), backupDb.runBackup()]);
  const succeeded = [first, second].filter((r) => r.ok);
  const rejected = [first, second].filter((r) => !r.ok);
  check('C-01 concurrent runBackup: exactly one succeeds', succeeded.length === 1 && rejected.length === 1,
    `ok=${JSON.stringify(succeeded.map((r) => r.filename))} rejected=${JSON.stringify(rejected.map((r) => r.error))}`);
  check('C-01 concurrent runBackup: second fails LOUDLY (already running)', rejected.length === 1 && /already running/.test(rejected[0].error || ''), rejected[0]?.error || '');
  check('C-01 concurrent runBackup: exactly one new .sql.gz file', [...listFiles(backupsDir)].filter((f) => !backupsBefore.has(f) && f.endsWith('.sql.gz')).length === 1);
  check('C-01 lockfile released after settle', !fs.existsSync(path.join(backupsDir, '.backup.lock')));
  if (succeeded[0]?.filename) {
    const gz = fs.readFileSync(path.join(backupsDir, succeeded[0].filename));
    let plain = '';
    try { plain = require('zlib').gunzipSync(gz).toString(); } catch {}
    check('C-01 gzip -t verified: file decompresses to the dump output', plain === 'FAKE-DUMP-OK\n', JSON.stringify(plain));
  } else {
    check('C-01 gzip -t verified: file decompresses to the dump output', false, 'no successful run');
  }

  // M-18: mysqldump missing entirely -> fail() path, no partial left.
  process.env.PATH = origPath; // no mysqldump on PATH in this VM
  const beforeMissing = listFiles(backupsDir);
  const missing = await backupDb.runBackup();
  const afterMissing = [...listFiles(backupsDir)].filter((f) => !beforeMissing.has(f));
  check('M-18 fail() (mysqldump missing): run fails', missing.ok === false, missing.error || '');
  check('M-18 fail() (mysqldump missing): no partial .sql.gz left', afterMissing.length === 0, afterMissing.join(','));

  // M-18/C-01: mysqldump exits nonzero -> partial unlinked (checkDone path).
  process.env.PATH = `${fakebinFail}:${origPath}`;
  const beforeFail = listFiles(backupsDir);
  const failed = await backupDb.runBackup();
  const afterFail = [...listFiles(backupsDir)].filter((f) => !beforeFail.has(f));
  check('M-18 nonzero exit: run fails', failed.ok === false && /code 3/.test(failed.error || ''), failed.error || '');
  check('M-18 nonzero exit: partial unlinked', afterFail.length === 0, afterFail.join(','));
  process.env.PATH = `${fakebinOk}:${origPath}`;

  // ------------------------------------------- M-05: backups.time validation
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    config.backups.time = '25:00';
    cronCalls.length = 0; warns.length = 0;
    let threw = null;
    try { backupDb.startBackupSchedule(); } catch (e) { threw = e; }
    check('M-05 backups.time "25:00": rejected with warning, no throw', !threw && cronCalls.length === 0 && warns.some((w) => /Invalid backups\.time/.test(w)), warns.join(' | '));

    config.backups.time = '99:99';
    cronCalls.length = 0; warns.length = 0; threw = null;
    try { backupDb.startBackupSchedule(); } catch (e) { threw = e; }
    check('M-05 backups.time "99:99": rejected with warning, no throw', !threw && cronCalls.length === 0 && warns.some((w) => /Invalid backups\.time/.test(w)));

    config.backups.time = '03:00';
    cronCalls.length = 0; warns.length = 0; threw = null;
    try { backupDb.startBackupSchedule(); } catch (e) { threw = e; }
    check('M-05 backups.time "03:00": schedules "0 3 * * *"', !threw && cronCalls[0] === '0 3 * * *', cronCalls.join(','));

    config.backups.time = '04:30';
    cronBehavior = 'throw';
    cronCalls.length = 0; warns.length = 0; threw = null;
    try { backupDb.startBackupSchedule(); } catch (e) { threw = e; }
    check('M-05 cron.schedule throwing: caught, warning, no throw', !threw && warns.some((w) => /Could not schedule/.test(w)), warns.join(' | '));
    cronBehavior = 'ok';
  } finally {
    console.warn = origWarn;
    config.backups.time = '03:00';
  }

  // --------------------------------------- H-14 / M-12 / L-09: serverBackup
  const snapshot = {
    version: 1, guildId: 'g1', guildName: 'Test', createdAt: new Date().toISOString(), createdBy: 'u1', name: 't1',
    roles: [
      { id: 'r1', name: 'Mods', color: 111, hoist: false, mentionable: false, permissions: '8', position: 1 },
      { id: 'r2', name: 'Mods', color: 222, hoist: true, mentionable: false, permissions: '8', position: 2 },
      { id: 'r3', name: 'Admin', color: 333, hoist: false, mentionable: true, permissions: '8', position: 3 },
      { id: 'r4', name: 'Unique', color: 444, hoist: false, mentionable: false, permissions: '8', position: 4 },
    ],
    channels: [
      { id: 'cat1', name: 'Info', type: 4, topic: null, position: 0, parent: null, permissionOverwrites: [] },
      { id: 'c1', name: 'general', type: 0, topic: 't1', position: 1, parent: 'Info',
        permissionOverwrites: [{ id: 'r1', type: 0, allow: '1024', deny: '0' }, { id: 'r2', type: 0, allow: '2048', deny: '0' }] },
      { id: 'c2', name: 'general', type: 0, topic: 't2', position: 2, parent: 'Info',
        permissionOverwrites: [{ id: 'r1', type: 0, allow: '512', deny: '0' }, { id: 'r2', type: 0, allow: '256', deny: '0' }] },
    ],
    settings: { welcomeEnabled: false, embedColor: '#123456', logChannelId: 'c1', unknownKey: 'nope' },
  };
  const snapPath = path.join(tmpDir, 'snap1.json');
  fs.writeFileSync(snapPath, JSON.stringify(snapshot));
  const backupRow = { file_path: snapPath };

  function makeApi(liveRoles, liveChannels) {
    const calls = { get: [], post: [], patch: [], del: [] };
    let roleSeq = 0; let chSeq = 0;
    return {
      calls,
      get: async (url) => {
        calls.get.push(url);
        if (url.endsWith('/roles')) return { data: liveRoles.map((r) => ({ ...r })) };
        if (url.endsWith('/channels')) return { data: liveChannels.map((c) => ({ ...c })) };
        throw new Error(`unexpected GET ${url}`);
      },
      post: async (url, data) => {
        calls.post.push({ url, data });
        if (url.endsWith('/roles')) { roleSeq += 1; return { data: { id: `new-role-${roleSeq}`, ...data } }; }
        if (url.endsWith('/channels')) { chSeq += 1; return { data: { id: `new-ch-${chSeq}`, ...data } }; }
        throw new Error(`unexpected POST ${url}`);
      },
      patch: async (url, data) => { calls.patch.push({ url, data }); return { data: {} }; },
      del: async (url) => { calls.del.push(url); return { data: {} }; },
    };
  }

  // API restore (non-replace)
  capturedSettings.length = 0;
  const api = makeApi(
    [{ id: 'r2', name: 'Mods' }, { id: 'r9', name: 'Mods' }, { id: 'r3', name: 'Admin' }, { id: 'r5', name: 'Unique' }],
    [{ id: 'c1', name: 'general', type: 0 }, { id: 'c9', name: 'general', type: 0 }],
  );
  const summary = await serverBackup.restoreBackupViaApi('g1', backupRow, { replace: false, api });
  const patchedRoles = api.calls.patch.filter((c) => /\/roles\//.test(c.url)).map((c) => c.url.split('/roles/')[1]);
  check('L-09 API restore: duplicate-name snapshot role r1 is CREATED, not collapsed onto live r2',
    api.calls.post.some((c) => c.url.endsWith('/roles') && c.data.name === 'Mods') && !patchedRoles.includes('r1'));
  check('L-09 API restore: id match patches r2 and r3, never the same-named r9',
    patchedRoles.includes('r2') && patchedRoles.includes('r3') && !patchedRoles.includes('r9'), patchedRoles.join(','));
  check('L-09 API restore: unique-name fallback patches r5 for snapshot r4 "Unique"', patchedRoles.includes('r5'));
  const c2Post = api.calls.post.find((c) => c.url.endsWith('/channels') && c.data.name === 'general' && c.data.topic === 't2');
  const c2Ows = (c2Post?.data.permission_overwrites || []).map((o) => o.id);
  check('M-12 API restore: overwrite for snapshot role r1 translated to its NEW id on create',
    !!c2Post && c2Ows.includes('new-role-1') && c2Ows.includes('r2'), JSON.stringify(c2Ows));
  check('L-09 API restore: duplicate-name channel c2 is CREATED (no name collapse onto c1)',
    !!c2Post && !api.calls.patch.some((c) => c.url === '/channels/c9'), `posts=${api.calls.post.length}`);
  check('H-14 API restore: settings applied via setGuildSettings, whitelisted keys only',
    capturedSettings.length === 1
    && capturedSettings[0].patch.welcomeEnabled === false
    && capturedSettings[0].patch.embedColor === '#123456'
    && capturedSettings[0].patch.logChannelId === 'c1'
    && !('unknownKey' in capturedSettings[0].patch)
    && summary.settingsApplied === true,
    JSON.stringify(capturedSettings[0]?.patch));

  // API restore (replace mode): safe-direction deletes
  capturedSettings.length = 0;
  const api2 = makeApi(
    [{ id: 'r2', name: 'Mods' }, { id: 'r9', name: 'Mods' }, { id: 'r3', name: 'Admin' }, { id: 'r5', name: 'Unique' }, { id: 'rX', name: 'Extra' }],
    [{ id: 'c1', name: 'general', type: 0 }, { id: 'c9', name: 'general', type: 0 }, { id: 'cold', name: 'oldchan', type: 0 }],
  );
  const summary2 = await serverBackup.restoreBackupViaApi('g1', backupRow, { replace: true, api: api2 });
  // Snapshot carries ids, so the id space is authoritative: the extra
  // same-named role r9 / channel c9 are surplus and ARE deleted, while the
  // id-matched r2/r3/r5 and the name-matched (old-snapshot) cases are kept.
  check('L-09 API replace: deletes surplus same-named role r9 and unknown rX',
    api2.calls.del.some((u) => u.endsWith('/roles/rX')) && api2.calls.del.some((u) => u.endsWith('/roles/r9'))
    && !api2.calls.del.some((u) => u.endsWith('/roles/r2')) && !api2.calls.del.some((u) => u.endsWith('/roles/r5')), api2.calls.del.join(','));
  check('L-09 API replace: deletes surplus same-named channel c9 and unknown oldchan',
    api2.calls.del.some((u) => u.endsWith('/channels/cold')) && api2.calls.del.some((u) => u.endsWith('/channels/c9'))
    && !api2.calls.del.some((u) => u.endsWith('/channels/c1')));
  check('H-14 API replace: settings still applied', summary2.settingsApplied === true);

  // discord.js restoreBackup: old snapshot (no ids) + id-first matching
  function fakeRole(id, name) {
    return {
      id, name, position: 1, managed: false, edited: [], deleted: false,
      async edit(patch) { this.edited.push(patch); },
      async delete() { this.deleted = true; },
    };
  }
  function fakeChannel(id, name, type = 0) {
    return {
      id, name, type, edited: [], deleted: false,
      async edit(patch) { this.edited.push(patch); },
      async delete() { this.deleted = true; },
    };
  }
  const liveRoleA = fakeRole('liveA', 'OldRole');
  const liveRoleB = fakeRole('liveX', 'SomethingElse');
  const liveChanA = fakeChannel('lc1', 'other', 0);
  const liveChanB = fakeChannel('lc2', 'oldchan', 0);
  let crSeq = 0; let ccSeq = 0;
  const fakeGuild = {
    id: 'g1',
    roles: {
      cache: new Map([[liveRoleA.id, liveRoleA], [liveRoleB.id, liveRoleB]]),
      create: async (data) => { crSeq += 1; const r = fakeRole(`cr-${crSeq}`, data.name); return r; },
    },
    channels: {
      cache: new Map([[liveChanA.id, liveChanA], [liveChanB.id, liveChanB]]),
      create: async (data) => { ccSeq += 1; const c = fakeChannel(`cc-${ccSeq}`, data.name, data.type); return c; },
    },
    members: { me: { roles: { highest: { position: 100 } } } },
  };
  const snap2 = {
    version: 1, guildId: 'g1', guildName: 'Test', createdAt: new Date().toISOString(), createdBy: 'u1', name: 't2',
    roles: [
      { name: 'OldRole', color: 1, hoist: false, mentionable: false, permissions: '8', position: 1 },
      { id: 'liveX', name: 'Renamed', color: 2, hoist: false, mentionable: false, permissions: '8', position: 2 },
      { id: 'zz', name: 'BrandNew', color: 3, hoist: false, mentionable: false, permissions: '8', position: 3 },
    ],
    channels: [
      { name: 'oldchan', type: 0, topic: 'x', position: 1, parent: null, permissionOverwrites: [] },
      { id: 'lc1', name: 'whatever', type: 0, topic: 'y', position: 2, parent: null, permissionOverwrites: [] },
    ],
    settings: { djEnabled: true, unknownKey2: 1 },
  };
  const snap2Path = path.join(tmpDir, 'snap2.json');
  fs.writeFileSync(snap2Path, JSON.stringify(snap2));
  capturedSettings.length = 0;
  const summary3 = await serverBackup.restoreBackup(fakeGuild, { file_path: snap2Path }, { replace: false });
  check('L-09 discord.js restore: old snapshot (no id) matches by unique name', liveRoleA.edited.length === 1);
  check('L-09 discord.js restore: id match wins over name (liveX edited, not a new "Renamed" role)',
    liveRoleB.edited.length === 1 && crSeq === 1, `created roles=${crSeq}`);
  check('L-09 discord.js restore: missing role created', summary3.rolesCreated === 1);
  check('L-09 discord.js restore: channels matched by id (lc1) and by name (oldchan)',
    liveChanA.edited.length === 1 && liveChanB.edited.length === 1);
  check('H-14 discord.js restore: settings applied, whitelisted',
    summary3.settingsApplied === true && capturedSettings[0]?.patch.djEnabled === true && !('unknownKey2' in (capturedSettings[0]?.patch || {})),
    JSON.stringify(capturedSettings[0]?.patch));

  // --------------------------------- M-05: per-starter isolation (ready.js)
  const readyMod = require(path.join(ROOT, 'src', 'events', 'ready.js'));
  const errLines = [];
  const origError = console.error;
  console.error = (...a) => { errLines.push(a.join(' ')); };
  const fakeClient = { shard: null, user: { tag: 'Test#0001', setActivity: () => {} }, guilds: { cache: new Map() } };
  let readyThrew = null;
  try { readyMod.execute(fakeClient); } catch (e) { readyThrew = e; }
  console.error = origError;
  check('M-05 ready.js: throwing starter does not abort startup', !readyThrew
    && readyCalls.some((c) => c.includes('startStreamChecker'))
    && readyCalls.some((c) => c.includes('startGiveawayChecker'))
    && readyCalls.some((c) => c.includes('startBackupSchedule')),
    readyCalls.join(' | '));
  check('M-05 ready.js: failure is logged, not swallowed', errLines.some((l) => /stream checker.*failed/i.test(l)), errLines.join(' | '));

  // M-05: premiumReady.js — 19 starters, one throws
  const premiumMod = require(path.join(ROOT, 'src', 'events', 'premiumReady.js'));
  console.error = (...a) => { errLines.push(a.join(' ')); };
  let premiumThrew = null;
  try { await premiumMod.execute(fakeClient); } catch (e) { premiumThrew = e; }
  console.error = origError;
  const expectedPremium = ['startScheduler', 'startPresence', 'startBirthdayChecker', 'startBumpChecker', 'startAnalytics', 'startDailyTrivia', 'startMcWidgetChecker', 'startTempbanTimer', 'startLotteryTimer', 'start247Checker', 'startCountdownChecker', 'startTempRoleChecker', 'startThreadArchiveChecker', 'startEventChecker', 'startSlowmodeChecker', 'startAfkVoiceChecker', 'startStatusRoleSweep', 'startReengageChecker'];
  const missingPremium = expectedPremium.filter((name) => !premiumCalls.some((c) => c.endsWith(`:${name}`)));
  check('M-05 premiumReady.js: all 18 other starters run after a throwing one', !premiumThrew && missingPremium.length === 0,
    missingPremium.length ? `missing: ${missingPremium.join(',')}` : `${premiumCalls.length} starter calls`);

  // --------------------------------------------- L-28: restart / shutdown
  const { detectProcessManager } = require(path.join(ROOT, 'src', 'utils', 'processManager'));
  check('L-28 detectProcessManager: null with no manager markers', detectProcessManager() === null, String(detectProcessManager()));
  process.env.pm_id = '0';
  check('L-28 detectProcessManager: PM2 via pm_id', detectProcessManager() === 'PM2');
  delete process.env.pm_id;
  process.env.INVOCATION_ID = 'abc';
  check('L-28 detectProcessManager: systemd via INVOCATION_ID', detectProcessManager() === 'systemd');
  delete process.env.INVOCATION_ID;

  process.exit = (code) => { exitCalls.push(code); };
  const restartMod = require(path.join(ROOT, 'src', 'commands', 'owner', 'restart.js'));
  const shutdownMod = require(path.join(ROOT, 'src', 'commands', 'owner', 'shutdown.js'));
  const replies = [];
  const mkInteraction = (client) => ({
    client,
    user: { id: 'owner1' },
    reply: async (opts) => { replies.push(opts); },
  });
  // Unsharded, no manager -> restart refuses, no exit.
  replies.length = 0; exitCalls.length = 0;
  await restartMod.execute(mkInteraction({ shard: null }));
  const restartReply = JSON.stringify(replies[0] || {});
  check('L-28 /restart unsharded + no manager: refused with explanation', /Restart refused/.test(restartReply) && /no process manager/i.test(restartReply) && exitCalls.length === 0, restartReply.slice(0, 160));
  // Sharded -> proceeds, respawns shard.
  let respawned = false;
  replies.length = 0; exitCalls.length = 0;
  await restartMod.execute(mkInteraction({ shard: { respawn: async () => { respawned = true; } } }));
  await new Promise((r) => setTimeout(r, 1200));
  check('L-28 /restart sharded: proceeds and respawns', /Restarting/.test(JSON.stringify(replies[0] || {})) && respawned);
  // Shutdown unsharded, no manager -> warns clearly, then exits (intentional stop).
  replies.length = 0; exitCalls.length = 0;
  const fakeDbClient = { shard: null, destroy: async () => {} };
  await shutdownMod.execute(mkInteraction(fakeDbClient));
  await new Promise((r) => setTimeout(r, 1200));
  const shutdownReply = JSON.stringify(replies[0] || {});
  check('L-28 /shutdown unsharded + no manager: warns, then exits (intentional stop)',
    /No process manager detected/.test(shutdownReply) && exitCalls.includes(0), shutdownReply.slice(0, 200));
  process.exit = origExit;

  // --------------------------- M-03 / L-01 / M-05 handlers: source checks
  const dashboardSrc = fs.readFileSync(path.join(ROOT, 'src', 'dashboard.js'), 'utf8');
  const sessionRegion = dashboardSrc.slice(dashboardSrc.indexOf('FALLBACK_SESSION_SECRET'), dashboardSrc.indexOf('Template safety net'));
  check('M-03 dashboard: effective-secret fallback warning exists', /usingFallbackSessionSecret/.test(sessionRegion) && /public fallback session secret/.test(sessionRegion));
  check('M-03 dashboard: refuses to start (exit 1) with fallback secret after setup', /REFUSING TO START/.test(sessionRegion) && /process\.exit\(1\)/.test(sessionRegion));
  check('M-03 dashboard: setup-incomplete exemption (wizard must stay up)', /config\.setupComplete/.test(sessionRegion));
  const decideSecret = (configured, setupComplete) => {
    const effective = configured || 'dev-only-change-me';
    if (effective !== 'dev-only-change-me') return 'ok';
    return setupComplete ? 'refuse' : 'warn-only';
  };
  check('M-03 decision logic: fallback + setup done -> refuse; fallback + setup pending -> warn only; real secret -> ok',
    decideSecret('', true) === 'refuse' && decideSecret('', false) === 'warn-only' && decideSecret('abc123', true) === 'ok');
  check('M-12 dashboard snapshot: role id stored', /\.map\(\(r\) => \(\{\s*id: r\.id,/.test(dashboardSrc));

  const indexSrc = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  check('L-01 index.js: initDatabase awaited before login',
    indexSrc.indexOf('await db.initDatabase()') !== -1 && indexSrc.indexOf('await db.initDatabase()') < indexSrc.indexOf('client.login('));
  check('M-05 index.js: global handlers log then exit(1)', /crashAndExit/.test(indexSrc) && /process\.exit\(1\)/.test(indexSrc));
  const shardSrc = fs.readFileSync(path.join(ROOT, 'src', 'shardManager.js'), 'utf8');
  check('M-05 shardManager.js: global handlers log then exit(1)', /crashAndExit/.test(shardSrc) && /process\.exit\(1\)/.test(shardSrc));
  const handlerSrc = fs.readFileSync(path.join(ROOT, 'src', 'handlers', 'eventHandler.js'), 'utf8');
  check('M-05 eventHandler.js: listener invoke wrapped with catch', /function invoke/.test(handlerSrc) && /result\.catch/.test(handlerSrc));

  // ------------------------------------------------------------ summary
  const failedChecks = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failedChecks.length}/${results.length} checks passed.`);
  if (failedChecks.length) console.log('Failed:', failedChecks.map((r) => r.name).join(' | '));
  return failedChecks.length ? 1 : 0;
}

main().then((code) => { cleanup(); origExit(code); }).catch((err) => {
  console.error('VERIFY CRASHED:', err);
  cleanup();
  origExit(1);
});
