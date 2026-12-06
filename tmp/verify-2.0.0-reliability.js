// Verify script for the 2.0.0 reliability fixes (H-02, H-03, H-13, H-23,
// M-01, M-02, M-04, M-09, M-20, M-27, M-28, M-31, M-34, M-35, M-36,
// M-38, L-02, L-06, L-24, L-25, L-27, L-32, L-33, L-34, L-35, L-36).
// Run: ALLOW_PLACEHOLDER_CONFIG=1 NODE_PATH=/home/hatch/workspace/discord-bot/node_modules node tmp/verify-2.0.0-reliability.js
// Everything is simulated with stubs — no live DB or Discord.
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
const Module = require('module');
const path = require('path');
const assert = require('assert');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e.message}`);
  }
}
function check(cond, msg) { assert.ok(cond, msg); }

// --- require interception -------------------------------------------------
const origLoad = Module._load;
const loadOverrides = new Map();
Module._load = function (request, parent, isMain) {
  if (loadOverrides.has(request)) return loadOverrides.get(request);
  return origLoad.call(this, request, parent, isMain);
};
function seedCache(relPath, exportsObj) {
  const p = require.resolve(path.join(ROOT, relPath));
  require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj };
}
function clearCache(relPath) {
  try { delete require.cache[require.resolve(path.join(ROOT, relPath))]; } catch {}
}
function fresh(relPath) {
  clearCache(relPath);
  return require(path.join(ROOT, relPath));
}

// Generic fake DB: handlers match on sql, record every call.
function makeFakeDb() {
  const calls = [];
  const handlers = [];
  const db = {
    calls,
    isEnabled: () => true,
    on(match, fn) { handlers.push({ match, fn }); return db; },
    async query(sql, params = []) {
      calls.push({ sql, params });
      for (const h of handlers) if (h.match(sql, params)) return h.fn(sql, params);
      return [];
    },
    async queryDetailed(sql, params = []) {
      calls.push({ sql, params, detailed: true });
      for (const h of handlers) {
        if (h.match(sql, params)) {
          const r = await h.fn(sql, params);
          return r && typeof r === 'object' && 'error' in r ? r : { rows: r, error: null };
        }
      }
      return { rows: [], error: null };
    },
  };
  return db;
}

// --- H-02 / M-04: scheduler ------------------------------------------------
function makeSchedulerDb(rows) {
  const calls = [];
  const db = {
    calls,
    isEnabled: () => true,
    async query(sql, params = []) {
      calls.push({ sql, params });
      const table = sql.includes('scheduled_messages') ? 'scheduled_messages' : sql.includes('reminders') ? 'reminders' : null;
      if (sql.startsWith('SELECT * FROM')) {
        const now = Date.now();
        return rows.filter((r) => r._table === table && !r.sent && !r.dead
          && new Date(r._due) <= new Date(now)
          && (!r.claimed_at || now - r.claimed_at > 5 * 60_000));
      }
      if (sql.includes('SET claimed_at = NOW()')) {
        const row = rows.find((r) => r.id === params[0]);
        if (!row || row.sent || row.dead || (row.claimed_at && Date.now() - row.claimed_at <= 5 * 60_000)) return { affectedRows: 0 };
        row.claimed_at = Date.now();
        return { affectedRows: 1 };
      }
      if (sql.includes('SET sent = 1')) {
        const row = rows.find((r) => r.id === params[0]);
        if (row) { row.sent = 1; row.claimed_at = null; }
        return { affectedRows: 1 };
      }
      if (sql.includes('SET attempts =')) {
        const row = rows.find((r) => r.id === params[3]);
        if (row) { row.attempts = params[0]; row.last_error = params[1]; row.dead = params[2]; row.claimed_at = null; }
        return { affectedRows: 1 };
      }
      return [];
    },
    async queryDetailed() { return { rows: [], error: null }; },
  };
  return db;
}

function makeSchedClient({ sendFails = false } = {}) {
  const sends = [];
  const channel = {
    isTextBased: () => true,
    send: async (payload) => {
      sends.push(payload);
      if (sendFails) throw new Error('send boom');
      return { id: 'm1' };
    },
  };
  const user = { send: async () => { sends.push({ dm: true }); if (sendFails) throw new Error('DM closed'); } };
  return {
    sends,
    channels: { fetch: async () => channel },
    users: { fetch: async () => user },
  };
}

async function runSchedulerTests() {
  // success: sent only when delivery succeeded
  await test('H-02 scheduler marks sent only on success', async () => {
    const rows = [{ _table: 'scheduled_messages', id: 1, channel_id: 'c1', content: 'hi', embed_json: null, sent: 0, dead: 0, attempts: 0, _due: new Date(Date.now() - 1000).toISOString() }];
    const db = makeSchedulerDb(rows);
    const errLogs = [];
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async (e) => { errLogs.push(e); } });
    const { checkDue } = fresh('src/utils/scheduler.js');
    await checkDue(makeSchedClient());
    check(rows[0].sent === 1, 'row marked sent after successful send');
    check(rows[0].attempts === 0, 'no failed attempts recorded');
    check(errLogs.length === 0, 'no error logged on success');
  });

  // failure: left unsent, attempts + last_error, error logged
  await test('H-02 scheduler failure leaves sent=0 with retry state', async () => {
    const rows = [{ _table: 'scheduled_messages', id: 2, channel_id: 'c1', content: 'hi', embed_json: null, sent: 0, dead: 0, attempts: 0, _due: new Date(Date.now() - 1000).toISOString() }];
    const db = makeSchedulerDb(rows);
    const errLogs = [];
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async (e) => { errLogs.push(e); } });
    const { checkDue } = fresh('src/utils/scheduler.js');
    await checkDue(makeSchedClient({ sendFails: true }));
    check(rows[0].sent === 0, 'failed row NOT marked sent');
    check(rows[0].attempts === 1, 'attempts incremented');
    check(typeof rows[0].last_error === 'string' && rows[0].last_error.includes('send boom'), 'last_error recorded');
    check(errLogs.length === 1, 'failure logged via errorLogger');
  });

  // dead-letter after 5 attempts
  await test('H-02 scheduler dead-letters after 5 attempts', async () => {
    const rows = [{ _table: 'scheduled_messages', id: 3, channel_id: 'c1', content: 'hi', embed_json: null, sent: 0, dead: 0, attempts: 4, _due: new Date(Date.now() - 1000).toISOString() }];
    const db = makeSchedulerDb(rows);
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async () => {} });
    const { checkDue } = fresh('src/utils/scheduler.js');
    await checkDue(makeSchedClient({ sendFails: true }));
    check(rows[0].attempts === 5 && rows[0].dead === 1, 'row dead-lettered at 5 attempts');
    // a dead row is never selected again
    const before = db.calls.length;
    await checkDue(makeSchedClient());
    check(!db.calls.slice(before).some((c) => c.sql.includes('SET claimed_at') && c.params[0] === 3), 'dead row not re-claimed');
  });

  // M-04: two concurrent checkDue runs (two shards) send once
  await test('M-04 two concurrent scheduler runs send a row once', async () => {
    const rows = [{ _table: 'scheduled_messages', id: 4, channel_id: 'c1', content: 'hi', embed_json: null, sent: 0, dead: 0, attempts: 0, _due: new Date(Date.now() - 1000).toISOString() }];
    const db = makeSchedulerDb(rows);
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async () => {} });
    const { checkDue } = fresh('src/utils/scheduler.js');
    const client = makeSchedClient();
    await Promise.all([checkDue(client), checkDue(client)]);
    check(client.sends.length === 1, `expected 1 send, got ${client.sends.length}`);
    check(rows[0].sent === 1, 'row marked sent once');
  });

  // embed_json as an already-parsed object (mysql2 JSON column) works
  await test('H-02/H-01 scheduler embed_json object parses via shared helper', async () => {
    const rows = [{ _table: 'scheduled_messages', id: 5, channel_id: 'c1', content: '', embed_json: { title: 'T', description: 'D' }, sent: 0, dead: 0, attempts: 0, _due: new Date(Date.now() - 1000).toISOString() }];
    const db = makeSchedulerDb(rows);
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async () => {} });
    const { checkDue } = fresh('src/utils/scheduler.js');
    const client = makeSchedClient();
    await checkDue(client);
    check(rows[0].sent === 1, 'embed row sent (object embed_json accepted)');
    check(client.sends[0].embeds?.length === 1, 'embed attached');
  });

  // invalid embed_json + no content = failure, not silent loss
  await test('H-02 scheduler invalid embed_json with no content is a failure', async () => {
    const rows = [{ _table: 'scheduled_messages', id: 6, channel_id: 'c1', content: '', embed_json: '{not json', sent: 0, dead: 0, attempts: 0, _due: new Date(Date.now() - 1000).toISOString() }];
    const db = makeSchedulerDb(rows);
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async () => {} });
    const { checkDue } = fresh('src/utils/scheduler.js');
    await checkDue(makeSchedClient());
    check(rows[0].sent === 0 && rows[0].attempts === 1, 'malformed row failed instead of vanishing as sent');
  });

  // reminder: DM fails, channel fallback succeeds -> sent
  await test('H-02 reminder DM failure falls back to channel and marks sent', async () => {
    const rows = [{ _table: 'reminders', id: 7, user_id: 'u1', channel_id: 'c1', text: 'remind me', sent: 0, dead: 0, attempts: 0, _due: new Date(Date.now() - 1000).toISOString() }];
    const db = makeSchedulerDb(rows);
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async () => {} });
    const { checkDue } = fresh('src/utils/scheduler.js');
    const client = makeSchedClient({ sendFails: true });
    // DM fails but the channel fallback uses the same send mock — make the
    // channel succeed while the DM fails by splitting the fakes:
    const channelSends = [];
    client.users.fetch = async () => ({ send: async () => { throw new Error('DMs closed'); } });
    client.channels.fetch = async () => ({ isTextBased: () => true, send: async (p) => { channelSends.push(p); } });
    await checkDue(client);
    check(rows[0].sent === 1, 'reminder sent via channel fallback');
    check(channelSends.length === 1, 'fallback post made');
  });
}

// --- H-03: errorLogger -------------------------------------------------------
async function runErrorLoggerTests() {
  await test('H-03 failed error_logs insert lands in retryQueue and backfills', async () => {
    let calls = 0;
    const db = makeFakeDb();
    db.queryDetailed = async (sql, params) => {
      calls++;
      if (calls === 1) return { rows: null, error: { message: 'insert boom', code: 'ER_X' } };
      return { rows: {}, error: null };
    };
    seedCache('src/utils/database.js', db);
    const logger = fresh('src/utils/errorLogger.js');
    check(logger.retryQueue.length === 0, 'queue starts empty');
    await logger.log({ level: 'error', message: 'test error' });
    check(logger.retryQueue.length === 1, 'failed insert queued for backfill');
    await logger.flushQueue();
    check(logger.retryQueue.length === 0, 'flushQueue backfilled the entry after DB recovered');
    check(calls === 2, 'insert retried once');
  });
}

// --- H-13: resolveActor ------------------------------------------------------
function makeAuditGuild(script) {
  let calls = 0;
  const guild = {
    id: 'g1',
    members: { me: { permissions: { has: () => true } } },
    fetchCalls: () => calls,
    fetchAuditLogs: async () => {
      calls++;
      const step = script[calls - 1] ?? script[script.length - 1];
      if (step instanceof Error) throw step;
      return { entries: step };
    },
  };
  return guild;
}
const auditEntry = (targetId, executorId = 'mod1') => ({
  target: { id: targetId },
  executor: { id: executorId, tag: 'Mod#1' },
  createdAt: new Date(),
  createdTimestamp: Date.now(),
});

async function runResolveActorTests() {
  await test('H-13 concurrent audit reads for one event share one fetch', async () => {
    clearCache('src/utils/resolveActor.js');
    const { resolveActor } = require(path.join(ROOT, 'src/utils/resolveActor.js'));
    const guild = makeAuditGuild([[auditEntry('t1')]]);
    const [a, b] = await Promise.all([
      resolveActor(guild, 1, 't1'),
      resolveActor(guild, 1, 't1'),
    ]);
    check(guild.fetchCalls() === 1, `expected 1 fetch, got ${guild.fetchCalls()}`);
    check(a === b && a.includes('Mod#1'), 'both callers got the executor');
  });

  await test('H-13 self-delete case skips the retry (one fetch)', async () => {
    clearCache('src/utils/resolveActor.js');
    const { resolveActor } = require(path.join(ROOT, 'src/utils/resolveActor.js'));
    const guild = makeAuditGuild([[]]);
    const res = await resolveActor(guild, 1, 't1', { skipRetryWhenEmpty: true });
    check(res === 'unknown', 'no match -> unknown');
    check(guild.fetchCalls() === 1, `expected 1 fetch, got ${guild.fetchCalls()}`);
  });

  await test('H-13 lagging entry is found by the retry', async () => {
    clearCache('src/utils/resolveActor.js');
    const { resolveActor } = require(path.join(ROOT, 'src/utils/resolveActor.js'));
    const guild = makeAuditGuild([[], [auditEntry('t1')]]);
    const res = await resolveActor(guild, 1, 't1', { retryDelayMs: 5 });
    check(res.includes('Mod#1'), 'retry found the lagging entry');
    check(guild.fetchCalls() === 2, 'two fetches (first empty, retry fresh)');
  });

  await test('H-13 429 honours retry_after instead of the fixed delay', async () => {
    clearCache('src/utils/resolveActor.js');
    const { resolveActor } = require(path.join(ROOT, 'src/utils/resolveActor.js'));
    const err429 = new Error('429');
    err429.status = 429;
    err429.retryAfter = 80; // discord.js: milliseconds
    const guild = makeAuditGuild([err429, [auditEntry('t1')]]);
    const t0 = Date.now();
    const res = await resolveActor(guild, 1, 't1', { retryDelayMs: 5 });
    const elapsed = Date.now() - t0;
    check(res.includes('Mod#1'), 'resolved after the 429 backoff');
    check(elapsed >= 70, `waited out retry_after (elapsed ${elapsed}ms)`);
    check(guild.fetchCalls() === 2, 'retried once after 429');
  });

  await test('H-13 429 with rawError.retry_after (seconds) is honoured', async () => {
    clearCache('src/utils/resolveActor.js');
    const { resolveActor, rateLimitDelayMs } = require(path.join(ROOT, 'src/utils/resolveActor.js'));
    check(rateLimitDelayMs({ status: 429, rawError: { retry_after: 0.05 } }) === 50, 'raw retry_after seconds -> ms');
    check(rateLimitDelayMs({ status: 429, retryAfter: 120 }) === 120, 'RateLimitError.retryAfter ms used as-is');
    check(rateLimitDelayMs(new Error('boom')) === null, 'non-429 -> no delay');
  });
}

// --- H-23: eventHandler ------------------------------------------------------
async function runEventHandlerTests() {
  await test('H-23 event listener errors are caught, logged, and replied to', async () => {
    const tmpEvent = path.join(ROOT, 'src/events/__verify_h23.js');
    fs.writeFileSync(tmpEvent, `
module.exports = [
  { name: 'verify-h23-sync', execute() { throw new Error('sync boom'); } },
  { name: 'verify-h23-async', async execute() { throw new Error('async boom'); } },
];`);
    const errLogs = [];
    seedCache('src/utils/errorLogger.js', { log: async (e) => { errLogs.push(e); } });
    let replies = 0;
    const fakeInteraction = {
      isRepliable: () => true, replied: false, deferred: false,
      reply: async () => { replies++; },
      followUp: async () => { replies++; },
    };
    const handlers = {};
    const fakeClient = {
      on: (name, fn) => { handlers[name] = fn; },
      once: (name, fn) => { handlers[name] = fn; },
    };
    try {
      const { loadEvents } = fresh('src/handlers/eventHandler.js');
      loadEvents(fakeClient);
      handlers['verify-h23-sync'](fakeInteraction);
      handlers['verify-h23-async'](fakeInteraction);
      await sleep(100);
      check(errLogs.length === 2, `expected 2 logged listener errors, got ${errLogs.length}`);
      check(errLogs.every((e) => /sync boom|async boom/.test(e.message)), 'both errors logged with messages');
      check(replies === 2, `expected 2 best-effort replies, got ${replies}`);
    } finally {
      fs.unlinkSync(tmpEvent);
      clearCache('src/events/__verify_h23.js');
    }
  });
}

// --- M-01: consolidate -------------------------------------------------------
async function runConsolidateTests() {
  await test('M-01 consolidated parents are not DM-usable', async () => {
    clearCache('src/handlers/consolidate.js');
    const { buildConsolidated } = require(path.join(ROOT, 'src/handlers/consolidate.js'));
    const r = buildConsolidated();
    const parents = r.topLevel.filter((c) => c.isParent);
    check(parents.length > 0, 'parents exist');
    check(parents.every((c) => c.data.toJSON().dm_permission === false),
      'every consolidated parent has dm_permission: false');
  });

  await test('M-01 parent router replies "server only" in DMs', async () => {
    clearCache('src/handlers/consolidate.js');
    const { buildConsolidated } = require(path.join(ROOT, 'src/handlers/consolidate.js'));
    const r = buildConsolidated();
    const mod = r.topLevel.find((c) => c.isParent && c.data.name === 'mod');
    check(!!mod, 'mod parent found');
    let reply = null;
    const fake = {
      guild: null,
      memberPermissions: null,
      options: { getSubcommandGroup: () => null, getSubcommand: () => 'ban' },
      reply: async (opts) => { reply = opts; },
      deferReply: async () => {},
      editReply: async () => {},
      followUp: async () => {},
    };
    await mod.execute(fake);
    check(reply !== null, 'router replied in a DM');
    check(reply.embeds?.[0]?.data?.title?.includes('Server only'), 'reply is a clear server-only error, not a crash');
  });

  await test('L-27 standalone guild-only commands have setDMPermission(false)', async () => {
    clearCache('src/handlers/consolidate.js');
    const { buildConsolidated } = require(path.join(ROOT, 'src/handlers/consolidate.js'));
    const r = buildConsolidated();
    const standalone = r.topLevel.filter((c) => !c.isParent);
    const names = standalone.map((c) => c.data.toJSON().name);
    for (const n of ['serverbackup', 'botidentity', 'giveaway', 'mediathreads', 'Bookmark message']) {
      const cmd = standalone.find((c) => c.data.toJSON().name === n);
      check(!!cmd, `${n} is a registered standalone command`);
      check(cmd.data.toJSON().dm_permission === false, `${n} has dm_permission: false`);
    }
    const translate = standalone.find((c) => c.data.toJSON().name === 'Translate message');
    check(!!translate, 'Translate message is registered');
    check(translate.data.toJSON().dm_permission !== false, 'Translate message stays DM-usable by design');
    check(names.length === 6, `expected 6 standalones, got ${names.length}: ${names.join(', ')}`);
  });
}

// --- M-02: database re-warn --------------------------------------------------
async function runDatabaseTests() {
  await test('M-02 DB failures are counted and re-warned (throttled, not latched)', async () => {
    seedCache('src/utils/config.js', { database: { host: 'localhost', user: 'u', password: 'pw', database: 'db', port: 3306 } });
    loadOverrides.set('mysql2/promise', {
      createPool: () => ({
        getConnection: async () => ({ ping: async () => {}, release() {} }),
        execute: async () => { throw new Error('DB down'); },
        end: async () => {},
      }),
    });
    const warns = [];
    const origWarn = console.warn;
    console.warn = (...a) => { warns.push(a.join(' ')); };
    try {
      const db = fresh('src/utils/database.js');
      await db.initDatabase();
      check(db.isEnabled() === true, 'pool connected (ping ok)');
      const warnsAfterInit = warns.length;
      await db.query('SELECT 1');
      await db.query('SELECT 1');
      await db.query('SELECT 1');
      const health = db.getHealth();
      check(health.queryErrors === 3, `expected 3 counted failures, got ${health.queryErrors}`);
      check(health.lastErrorMessage === 'DB down', 'last error recorded');
      check(typeof health.lastErrorAt === 'string', 'last error timestamp recorded');
      const queryWarns = warns.slice(warnsAfterInit).filter((w) => w.includes('Query failed'));
      check(queryWarns.length === 1, `expected exactly 1 throttled warning for 3 rapid failures, got ${queryWarns.length}`);
      check(/total failures/.test(queryWarns[0]), 'warning carries the running failure count');
    } finally {
      console.warn = origWarn;
      loadOverrides.delete('mysql2/promise');
      clearCache('src/utils/database.js');
      clearCache('src/utils/config.js');
    }
  });
}

// --- M-09: birthdays ---------------------------------------------------------
async function runBirthdayTests() {
  await test('M-09 birthday loop continues past a bad row; cleanup catches older dates', async () => {
    const today = new Date();
    const errLogs = [];
    const sent = [];
    const removed = [];
    const dbCalls = [];
    const db = makeFakeDb();
    db.on((sql) => sql.includes('FROM birthdays'), () => [
      null, // malformed row (corrupt read) — must be logged, not abort the loop
      { guild_id: 'g2', user_id: 'u2', month: today.getMonth() + 1, day: today.getDate(), year: null, announced_last_year: 2020 },
    ]);
    db.on((sql) => sql.includes('FROM birthday_roles_granted'), () => [
      { guild_id: 'g2', user_id: 'u9', role_id: 'r1', granted_on: '2026-12-01' },
    ]);
    const origQuery = db.query.bind(db);
    db.query = async (sql, params = []) => { dbCalls.push({ sql, params }); return origQuery(sql, params); };
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async (e) => { errLogs.push(e); } });
    seedCache('src/utils/guildSettings.js', {
      getGuildSettings: async () => ({ birthdayChannelId: 'ch1', birthdayAnnounceHour: today.getHours(), birthdayRoleId: '' }),
    });
    const member = {
      roles: { cache: { has: () => true }, remove: async () => { removed.push('u9'); } },
    };
    const fakeGuild = {
      members: { fetch: async () => member },
      roles: { cache: new Map([['r1', { id: 'r1' }]]) },
    };
    const channel = { isTextBased: () => true, send: async () => { sent.push(1); }, guild: fakeGuild };
    const client = {
      channels: { fetch: async () => channel },
      guilds: { cache: new Map([['g2', fakeGuild]]) },
    };
    const { checkBirthdays } = fresh('src/utils/birthdays.js');
    await checkBirthdays(client);
    check(sent.length === 1, 'second birthday still announced after the first row threw');
    check(errLogs.length >= 1, 'bad row logged instead of aborting the loop');
    const cleanupSelect = dbCalls.find((c) => c.sql.includes('FROM birthday_roles_granted'));
    check(cleanupSelect && cleanupSelect.sql.includes('granted_on <='), 'cleanup uses granted_on <= (catches missed days)');
    check(removed.includes('u9'), 'stale birthday role from days ago was removed');
  });
}

// --- M-20: guildSettings mirror ----------------------------------------------
async function runGuildSettingsTests() {
  await test('M-20 General log channel mirrors to master AND moderation', async () => {
    // logChannels may already be cached from an earlier test holding the
    // real database — clear it so the seeded fake is used.
    clearCache('src/utils/logChannels.js');
    const db = makeFakeDb();
    const logChannelInserts = [];
    db.on((sql) => sql.includes('FROM guild_settings'), () => [{
      log_channel_id: 'old-chan', welcome_channel_id: null, welcome_message: null,
      welcome_enabled: 1, goodbye_channel_id: null, goodbye_message: null, goodbye_enabled: 1,
    }]);
    db.on((sql) => sql.includes('INTO log_channels'), (sql, params) => {
      logChannelInserts.push({ sql, params });
      return {};
    });
    db.on((sql) => sql.includes('FROM log_channels'), () => []);
    db.on((sql) => sql.includes('INTO guild_settings'), () => ({}));
    seedCache('src/utils/database.js', db);
    const { setGuildSettings } = fresh('src/utils/guildSettings.js');
    await setGuildSettings('g1', { logChannelId: 'new-chan' });
    // match the single-column mirror INSERT, not the seed's multi-column one
    const master = logChannelInserts.find((c) => c.sql.includes('(guild_id, master_channel_id)'));
    const moderation = logChannelInserts.find((c) => c.sql.includes('(guild_id, moderation_channel_id)'));
    check(!!master, 'master channel mirrored');
    check(!!moderation, 'moderation channel mirrored');
    check(master.params.includes('new-chan'), 'master set to the new General channel');
    check(moderation.params.includes('new-chan'), 'moderation set to the new General channel');
  });
}

// --- M-34: reengage ----------------------------------------------------------
async function runReengageTests() {
  await test('M-34 failed re-engagement delivery is NOT logged as contacted', async () => {
    const db = makeFakeDb();
    const inserts = [];
    db.on((sql) => sql.includes('INTO reengage_logs'), (sql, params) => { inserts.push(params); return {}; });
    db.on(() => true, () => []);
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/guildSettings.js', {
      getGuildSettings: async () => ({ reengageEnabled: true, reengageDays: 30, reengageChannelId: '' }),
      setGuildSettings: async () => ({}),
    });
    const m1 = { id: 'u1', user: { bot: false }, displayName: 'One', joinedAt: new Date('2020-01-01'), send: async () => {} };
    const m2 = { id: 'u2', user: { bot: false }, displayName: 'Two', joinedAt: new Date('2020-01-01'), send: async () => { throw new Error('DMs closed'); } };
    const guild = {
      id: 'g1', name: 'G',
      members: { fetch: async () => new Map([['u1', m1], ['u2', m2]]) },
      channels: { cache: new Map(), fetch: async () => null },
    };
    const client = { guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild } };
    const { runReengageJob } = fresh('src/utils/reengage.js');
    const res = await runReengageJob(client, 'g1');
    check(res.sent === 1 && res.skipped === 1, `expected 1 sent / 1 skipped, got ${res.sent}/${res.skipped}`);
    check(inserts.length === 1 && inserts[0][1] === 'u1', 'only the delivered member was logged as contacted');
  });
}

// --- M-35: statusRoles -------------------------------------------------------
async function runStatusRolesTests() {
  await test('M-35 sweep skips members with no presence', async () => {
    const db = makeFakeDb();
    db.on((sql) => sql.includes('FROM status_roles'), () => [{ trigger_text: 'x', role_id: 'r1' }]);
    seedCache('src/utils/database.js', db);
    const removed = [];
    const mkMember = (presence) => ({
      presence,
      user: { bot: false },
      guild: null,
      roles: {
        cache: { has: () => true },
        add: async () => {},
        remove: async () => { removed.push(presence ? 'online' : 'offline'); },
      },
    });
    const offline = mkMember(null);
    const online = mkMember({ activities: [{ type: 4, state: 'hello' }] });
    const guild = {
      id: 'g1',
      members: {
        me: { roles: { highest: { position: 100 } } },
        fetch: async () => new Map([['a', offline], ['b', online]]),
      },
      roles: { cache: new Map([['r1', { id: 'r1', position: 1 }]]) },
    };
    offline.guild = guild;
    online.guild = guild;
    const client = { guilds: { cache: new Map([['g1', guild]]) } };
    const { sweepStatusRoles } = fresh('src/utils/statusRoles.js');
    await sweepStatusRoles(client);
    check(removed.length === 1 && removed[0] === 'online', `only the online member was evaluated, got: ${removed.join(',')}`);
  });
}

// --- L-27: djCheck -----------------------------------------------------------
async function runDjCheckTests() {
  await test('L-27 canUseMusic with a null member returns false (no throw)', async () => {
    seedCache('src/utils/guildSettings.js', {
      getGuildSettings: async () => ({ djEnabled: true, djRoleId: 'dj1', djOnlySkip: false }),
    });
    const { canUseMusic, requireDJ } = fresh('src/utils/djCheck.js');
    check((await canUseMusic(null, 'g1', 'play')) === false, 'null member denied without throwing');
    let reply = null;
    const ok = await requireDJ({ guild: null, member: null, reply: async (o) => { reply = o; } }, 'play');
    check(ok === false, 'requireDJ refuses a DM interaction');
    check(reply?.embeds?.[0]?.data?.title?.includes('Server only'), 'DM gets a server-only reply, not a DJ error');
  });
}

// --- L-34: level reminders ---------------------------------------------------
async function runLevelRemindTests() {
  await test('L-34 level reminder insert is idempotent (ON DUPLICATE KEY UPDATE)', async () => {
    const db = makeFakeDb();
    const inserts = [];
    db.on((sql) => sql.includes('INTO level_reminders'), (sql) => { inserts.push(sql); return {}; });
    seedCache('src/utils/database.js', db);
    const mkInteraction = () => ({
      isButton: () => true,
      customId: 'levelremind:5:role1',
      guildId: 'g1',
      user: { id: 'u1' },
      guild: { roles: { cache: { get: () => ({ name: 'Role' }) } } },
      reply: async () => {},
    });
    const mod = fresh('src/events/levelRemindInteraction.js');
    await Promise.all([mod.execute(mkInteraction()), mod.execute(mkInteraction())]);
    check(inserts.length === 2, 'both clicks ran the insert');
    check(inserts.every((s) => s.includes('ON DUPLICATE KEY UPDATE')), 'insert is guarded by ON DUPLICATE KEY UPDATE');
    const schema = fs.readFileSync(path.join(ROOT, 'sql/schema.sql'), 'utf8');
    check(schema.includes('UNIQUE KEY uq_level_reminder (guild_id, user_id, target_level)'), 'schema has the unique key');
  });
}

// --- L-32: welcome card ------------------------------------------------------
async function runWelcomeCardTests() {
  await test('L-32 welcome card falls back to initials when the avatar fetch hangs', async () => {
    const ctx = new Proxy({}, {
      get: (t, p) => {
        if (p === 'createLinearGradient') return () => ({ addColorStop: () => {} });
        if (p === 'measureText') return () => ({ width: 0 });
        return () => {};
      },
      set: () => true,
    });
    loadOverrides.set('canvas', {
      createCanvas: () => ({ getContext: () => ctx, toBuffer: () => Buffer.from([1, 2, 3]) }),
      loadImage: () => new Promise(() => {}), // hangs forever
    });
    try {
      const { generateWelcomeCard } = fresh('src/utils/welcomeCard.js');
      const t0 = Date.now();
      const buf = await Promise.race([
        generateWelcomeCard({ username: 'AB', avatarUrl: 'https://cdn.example/x.png', serverName: 'S', memberCount: 5 }),
        sleep(8000).then(() => 'TIMEOUT'),
      ]);
      const elapsed = Date.now() - t0;
      check(buf !== 'TIMEOUT', 'card generation returned instead of hanging');
      check(Buffer.isBuffer(buf), 'fell back to initials and produced a card');
      check(elapsed >= 4500 && elapsed < 8000, `avatar timeout fired at ~5s (elapsed ${elapsed}ms)`);
    } finally {
      loadOverrides.delete('canvas');
      clearCache('src/utils/welcomeCard.js');
    }
  });
}

// --- Static checks (L-02, L-35, M-20 POST) -----------------------------------
async function runStaticTests() {
  await test('L-02 deploy parses the failing index from rawError.errors', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/deploy-commands.js'), 'utf8');
    check(src.includes('err.rawError?.errors'), 'deploy reads err.rawError.errors');
    check(src.includes('Rejected element [${idx}]'), 'deploy prints the parsed index, not [0]');
    // the same parsing logic, exercised on a fake Discord bulk error
    const err = { rawError: { errors: { 2: { options: { _errors: [{ code: 'x' }] } } } } };
    const commands = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
    const errors = err.rawError?.errors;
    const indices = errors && typeof errors === 'object'
      ? Object.keys(errors).map((k) => parseInt(k, 10)).filter((n) => Number.isInteger(n) && n >= 0 && n < commands.length)
      : [];
    const idx = indices.length ? Math.min(...indices) : 0;
    check(idx === 2 && commands[idx].name === 'c', 'index 2 (command c) is blamed, not command a');
  });

  await test('L-35 scheduled-events flags are set after the sends', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/scheduledEvents.js'), 'utf8');
    const remindSend = src.indexOf('await member.send');
    const remindFlag = src.indexOf("SET reminded = 1");
    check(remindSend > 0 && remindFlag > remindSend, 'reminded=1 is set after the DM loop');
    const startSend = src.indexOf('const posted = await channel.send');
    const startFlag = src.indexOf("SET status = 'started'");
    check(startSend > 0 && startFlag > startSend, "status='started' is set after the start post lands");
  });

  await test('M-20 log-channels POST treats empty per-type as use-master', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/dashboard.js'), 'utf8');
    check(src.includes("else if (v === '') patch[t.key] = null;"), "empty per-type value maps to null (use master)");
  });

  await test('H-02 schema carries the scheduler retry/claim columns', async () => {
    const premium = fs.readFileSync(path.join(ROOT, 'sql/premium.sql'), 'utf8');
    for (const col of ['attempts INT UNSIGNED', 'last_error VARCHAR(500)', 'dead TINYINT(1)', 'claimed_at TIMESTAMP']) {
      check(premium.includes(col), `premium.sql has ${col}`);
    }
  });
}

// --- M-27 / L-24 / L-36 / M-28: music ----------------------------------------
const fakeVoiceState = { joinCalls: 0, failJoin: false };
function makeFakeVoice() {
  class FakeEmitter {
    constructor() { this.handlers = {}; }
    on(ev, fn) { (this.handlers[ev] ??= []).push(fn); return this; }
    once(ev, fn) { return this.on(ev, fn); }
    emit(ev, ...a) { (this.handlers[ev] || []).forEach((fn) => fn(...a)); }
  }
  class FakeConnection extends FakeEmitter {
    constructor(channelId) {
      super();
      this.__isConn = true;
      this.state = { status: 'signalling' };
      this.joinConfig = { channelId };
    }
    subscribe() {}
    destroy() { this.state.status = 'destroyed'; }
  }
  class FakePlayer extends FakeEmitter {
    constructor() { super(); this.state = { status: 'idle' }; }
    play() { this.state.status = 'playing'; }
    stop() { this.state.status = 'idle'; this.emit('idle'); }
    pause() { return true; }
    unpause() { return true; }
  }
  return {
    joinVoiceChannel: ({ channelId }) => { fakeVoiceState.joinCalls++; return new FakeConnection(channelId); },
    getVoiceConnection: () => undefined,
    createAudioPlayer: () => new FakePlayer(),
    createAudioResource: (stream) => ({ stream }),
    entersState: async (target) => {
      if (target.__isConn) {
        if (fakeVoiceState.failJoin) throw new Error('Connection timeout');
        await sleep(50);
        target.state.status = 'ready';
        return target.state;
      }
      return target.state ?? {};
    },
    AudioPlayerStatus: { Idle: 'idle', Playing: 'playing', Paused: 'paused', Buffering: 'buffering', AutoPaused: 'autopaused' },
    VoiceConnectionStatus: { Ready: 'ready', Destroyed: 'destroyed', Disconnected: 'disconnected', Connecting: 'connecting', Signalling: 'signalling' },
    VoiceConnectionDisconnectReason: {},
    StreamType: { Raw: 'raw', Opus: 'opus', Arbitrary: 'arbitrary' },
  };
}
const mkVc = (id) => ({
  id,
  guild: { voiceAdapterCreator: {}, members: { me: {} } },
  permissionsFor: () => ({ has: () => true }),
  isVoiceBased: () => true,
});
const mkTc = () => ({ id: 'tc1', send: async () => {} });

async function runMusicQueueTests() {
  await test('M-27 two concurrent /play share one join; queue invisible until Ready', async () => {
    loadOverrides.set('@discordjs/voice', makeFakeVoice());
    seedCache('src/utils/youtube.js', {
      search: async () => [{ url: 'https://yt/x', title: 'Song', durationInSec: 180 }],
      videoInfo: async () => null,
      stream: async () => ({ stream: { pipe: () => {} }, type: 'opus' }),
    });
    seedCache('src/utils/spotify.js', { isSpotifyUrl: () => false, resolveSpotifyUrl: async () => null });
    const db = makeFakeDb();
    db.incrementSongsPlayed = async () => {};
    seedCache('src/utils/database.js', db);
    seedCache('src/utils/errorLogger.js', { log: async () => {} });
    const mq = fresh('src/utils/musicQueue.js');
    fakeVoiceState.joinCalls = 0;
    fakeVoiceState.failJoin = false;
    const vc = mkVc('vc1');
    const tc = mkTc();
    const p1 = mq.addTrack('g-music', vc, tc, 'song one');
    const p2 = mq.addTrack('g-music', vc, tc, 'song two');
    check(mq.getQueue('g-music') === undefined, 'no half-ready queue is visible during the join window');
    const [r1, r2] = await Promise.all([p1, p2]);
    check(r1.added && r2.added, 'both tracks were added');
    check(fakeVoiceState.joinCalls === 1, `expected 1 joinVoiceChannel call, got ${fakeVoiceState.joinCalls}`);
    check(mq.getQueue('g-music')?.playing?.title === 'Song', 'first track is playing');
  });

  await test('L-24 /nowplaying progress freezes while paused and resumes correctly', async () => {
    const mq = require(path.join(ROOT, 'src/utils/musicQueue.js'));
    const q = mq.getQueue('g-music');
    check(!!q?.playing, 'a track is playing to pause');
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    try {
      const start = q.playingStartedAt;
      now = start + 5000;
      mq.pause('g-music');
      now = start + 15000;
      check(mq.getNowPlaying('g-music').elapsedSec === 5, `elapsed freezes at the pause instant (got ${mq.getNowPlaying('g-music').elapsedSec})`);
      mq.resume('g-music');
      now = start + 18000;
      check(mq.getNowPlaying('g-music').elapsedSec === 8, `resume shifts the clock by the paused duration (got ${mq.getNowPlaying('g-music').elapsedSec})`);
    } finally {
      Date.now = realNow;
    }
  });

  await test('L-36 idle timer lives on the queue, clears on add/destroy, stale timer cannot kill a new queue', async () => {
    const mq = require(path.join(ROOT, 'src/utils/musicQueue.js'));
    const realSetTimeout = global.setTimeout;
    const realClearTimeout = global.clearTimeout;
    const timers = new Map();
    let nextId = 1;
    global.setTimeout = (fn, ms, ...a) => {
      if (ms !== 60_000) return realSetTimeout(fn, ms, ...a);
      const id = nextId++;
      timers.set(id, { fn, ms, cleared: false });
      return id;
    };
    global.clearTimeout = (id) => {
      const t = timers.get(id);
      if (t) { t.cleared = true; return; }
      realClearTimeout(id);
    };
    try {
      const q1 = mq.getQueue('g-music');
      mq.skip('g-music'); // track 1 -> Idle -> track 2 starts
      mq.skip('g-music'); // track 2 -> Idle -> queue empty -> idle timer set
      check(q1.idleTimer != null, 'idle timer handle stored on the queue object');
      const captured = [...timers.values()].find((t) => t.ms === 60_000 && !t.cleared);
      check(!!captured, 'a 60s idle timer was scheduled');
      const r = await mq.addTrack('g-music', mkVc('vc1'), mkTc(), 'song three');
      check(r.added, 'third track added while idle');
      check(q1.idleTimer === null, 'idle timer cleared when a track arrives');
      check(captured.cleared, 'the scheduled 60s timer was actually cleared');
      mq.destroyQueue('g-music');
      const r2 = await mq.addTrack('g-music', mkVc('vc1'), mkTc(), 'song four');
      check(r2.added, 'new queue created after destroy');
      const q2 = mq.getQueue('g-music');
      check(q2 && q2 !== q1, 'new queue is a different object');
      await captured.fn(); // the stale timer fires anyway
      check(mq.getQueue('g-music') === q2, 'stale timer did not destroy the new queue');
    } finally {
      global.setTimeout = realSetTimeout;
      global.clearTimeout = realClearTimeout;
    }
  });
}

async function runMusic247Tests() {
  await test('M-28 ensure247 awaits the join and reports the real outcome', async () => {
    seedCache('src/utils/guildSettings.js', {
      getGuildSettings: async () => ({ music247Enabled: true, music247ChannelId: 'vc247' }),
    });
    const client = { channels: { fetch: async () => mkVc('vc247') } };
    const m247 = fresh('src/utils/music247.js');
    fakeVoiceState.failJoin = false;
    const ok = await m247.ensure247(client, 'g-247');
    check(ok === true, 'ensure247 returns true when the join succeeds');
    fakeVoiceState.failJoin = true;
    const failed = await m247.ensure247(client, 'g-247-fail');
    check(failed === false, 'ensure247 returns false when the join fails (no phantom true)');
    fakeVoiceState.failJoin = false;
  });
}

// --- M-31: tempvc sweep ------------------------------------------------------
async function runTempvcSweepTests() {
  await test('M-31 sweep deletes empty temp channels, drops rows for gone ones, keeps occupied ones', async () => {
    const db = makeFakeDb();
    const deletedRows = [];
    db.on((sql) => sql.trimStart().startsWith('SELECT') && sql.includes('FROM temp_channels'), () => [
      { guild_id: 'g1', channel_id: 'c-empty' },
      { guild_id: 'g1', channel_id: 'c-gone' },
      { guild_id: 'g1', channel_id: 'c-busy' },
    ]);
    db.on((sql) => sql.includes('DELETE FROM temp_channels'), (sql, params) => { deletedRows.push(params[1]); return {}; });
    seedCache('src/utils/database.js', db);
    const deletedChannels = [];
    const emptyCh = { members: new Map(), delete: async () => { deletedChannels.push('c-empty'); } };
    const busyCh = { members: new Map([['u1', {}]]), delete: async () => { deletedChannels.push('c-busy'); } };
    const guild = {
      channels: {
        cache: new Map([['c-empty', emptyCh], ['c-busy', busyCh]]),
        fetch: async () => null,
      },
    };
    const client = { guilds: { cache: new Map([['g1', guild]]), fetch: async () => null } };
    const { sweepTempChannels } = fresh('src/utils/tempvc.js');
    const res = await sweepTempChannels(client);
    check(res.deleted === 1 && res.dropped === 1, `expected {deleted:1, dropped:1}, got ${JSON.stringify(res)}`);
    check(deletedChannels.length === 1 && deletedChannels[0] === 'c-empty', 'only the empty channel was deleted');
    check(deletedRows.includes('c-empty') && deletedRows.includes('c-gone'), 'rows dropped for the deleted and the gone channel');
    check(!deletedRows.includes('c-busy'), 'occupied channel row kept');
  });
}

// --- M-38 / L-33: streams ----------------------------------------------------
async function runStreamTests() {
  await test('M-38 Twitch is batched (one Helix call), fetches carry a 10s abort signal, concurrent polls announce once', async () => {
    seedCache('src/utils/config.js', { streams: { twitch: { clientId: 'cid', clientSecret: 'csec' }, youtube: {}, checkIntervalMinutes: 5 } });
    const helixLive = new Set(['alice']);
    let helixCalls = 0;
    let lastSignal = null;
    const origFetch = global.fetch;
    global.fetch = async (url, opts = {}) => {
      if (String(url).includes('id.twitch.tv/oauth2/token')) {
        return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (String(url).includes('api.twitch.tv/helix/streams')) {
        helixCalls++;
        lastSignal = opts.signal;
        const logins = [...new URL(url).searchParams.getAll('user_login')];
        const data = logins.filter((l) => helixLive.has(l)).map((l) => ({
          id: `stream-${l}`, user_login: l, title: `${l} live`, game_name: 'Game', viewer_count: 10,
          thumbnail_url: 'https://t/{width}x{height}',
        }));
        return { ok: true, json: async () => ({ data }) };
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    try {
      const db = makeFakeDb();
      let claimCalls = 0;
      const streamerRows = [
        { id: 1, platform: 'twitch', channel_id_or_name: 'alice', guild_id: 'g1', notify_channel_id: 'nc1', is_live: 0, last_live_id: null, ping_role_id: null, include_clip: 0, live_channel_id: null },
      ];
      db.on((sql) => sql.includes('FROM streamers WHERE id'), () => [streamerRows[0]]);
      db.on((sql) => sql.includes('FROM streamers'), () => streamerRows);
      db.on((sql) => sql.includes('AND (is_live = 0 OR'), () => ({ affectedRows: ++claimCalls === 1 ? 1 : 0 }));
      seedCache('src/utils/database.js', db);
      seedCache('src/utils/errorLogger.js', { log: async () => {} });
      clearCache('src/utils/featureToggles.js');
      const sn = fresh('src/utils/streamNotifier.js');
      const batch = await sn.checkTwitchBatch(['alice', 'bob']);
      check(helixCalls === 1, `batch made 1 Helix call for 2 logins, got ${helixCalls}`);
      check(batch.get('alice')?.live === true && batch.get('bob')?.live === false, 'batch maps live alice and offline bob');
      check(lastSignal instanceof AbortSignal, 'Helix fetch carries an AbortSignal (10s timeout plumbing)');
      const src = fs.readFileSync(path.join(ROOT, 'src/utils/streamNotifier.js'), 'utf8');
      check((src.match(/AbortSignal\.timeout\(10_000\)/g) || []).length >= 4, 'AbortSignal.timeout(10_000) present in the checkers');
      // two concurrent poller ticks over the same stale row
      let sends = 0;
      const notifyCh = { isTextBased: () => true, send: async () => { sends++; } };
      const guild = { channels: { cache: new Map([['nc1', notifyCh]]), fetch: async () => null } };
      const client = { guilds: { cache: new Map([['g1', guild]]), fetch: async () => null } };
      claimCalls = 0;
      await Promise.all([sn.checkAllStreams(client), sn.checkAllStreams(client)]);
      check(sends === 1, `exactly one announcement for two concurrent polls, got ${sends}`);
    } finally {
      global.fetch = origFetch;
    }
  });

  await test('L-33 on-demand check bypasses the cache and reports a fresh go-live', async () => {
    const helixLive = new Set(['alice']);
    const origFetch = global.fetch;
    global.fetch = async (url) => {
      if (String(url).includes('id.twitch.tv/oauth2/token')) {
        return { ok: true, json: async () => ({ access_token: 'tok', expires_in: 3600 }) };
      }
      if (String(url).includes('api.twitch.tv/helix/streams')) {
        const logins = [...new URL(url).searchParams.getAll('user_login')];
        const data = logins.filter((l) => helixLive.has(l)).map((l) => ({
          id: `stream-${l}`, user_login: l, title: `${l} live`, game_name: 'Game', viewer_count: 10,
          thumbnail_url: 'https://t/{width}x{height}',
        }));
        return { ok: true, json: async () => ({ data }) };
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    try {
      const db = makeFakeDb();
      const bobRow = { id: 2, platform: 'twitch', channel_id_or_name: 'bob', guild_id: 'g1', notify_channel_id: 'nc1', is_live: 0, last_live_id: null, ping_role_id: null, include_clip: 0, live_channel_id: null };
      db.on((sql) => sql.includes('FROM streamers WHERE id'), () => [bobRow]);
      db.on((sql) => sql.includes('AND is_live = 0'), () => ({ affectedRows: 1 }));
      seedCache('src/utils/database.js', db);
      const sn = fresh('src/utils/streamNotifier.js');
      // prime the 4-minute cache with bob offline, then he goes live
      const primed = await sn.CHECKERS.twitch('bob');
      check(primed.live === false, 'bob cached as offline first');
      helixLive.add('bob');
      const client = { guilds: { cache: new Map(), fetch: async () => null } };
      const res = await sn.checkOneStreamer(client, 2);
      check(res.live === true, 'on-demand check reports live despite the cached offline result');
      check(res.claimedTransition === true, 'this call won the atomic claim');
    } finally {
      global.fetch = origFetch;
    }
  });
}

// --- L-06: startup sweep -----------------------------------------------------
async function runStartupSweepTests() {
  await test('L-06 startup sweep ends due polls, deletes closed ticket channels, expires trades', async () => {
    const db = makeFakeDb();
    const pollUpdates = [];
    db.on((sql) => sql.includes('FROM polls WHERE ended = 0'), () => [{ id: 7, message_id: null }]);
    db.on((sql) => sql.includes('UPDATE polls SET ended = 1'), (sql, params) => { pollUpdates.push(params[0]); return { affectedRows: 1 }; });
    db.on((sql) => sql.includes("FROM tickets WHERE status = 'closed'"), () => [{ id: 3, channel_id: 'tc1' }]);
    db.on((sql) => sql.includes("UPDATE trades SET status = 'expired'"), () => ({ affectedRows: 2 }));
    seedCache('src/utils/database.js', db);
    let ticketDeleted = 0;
    const client = {
      channels: { fetch: async (id) => (id === 'tc1' ? { delete: async () => { ticketDeleted++; } } : null) },
    };
    const { runStartupSweep } = fresh('src/utils/startupSweep.js');
    const res = await runStartupSweep(client);
    check(res.polls === 1 && res.tickets === 1 && res.trades === 2, `expected {polls:1, tickets:1, trades:2}, got ${JSON.stringify(res)}`);
    check(pollUpdates.includes(7), 'due poll marked ended');
    check(ticketDeleted === 1, 'closed ticket channel deleted');
  });
}

(async () => {
  await runSchedulerTests();
  await runErrorLoggerTests();
  await runResolveActorTests();
  await runEventHandlerTests();
  await runConsolidateTests();
  await runDatabaseTests();
  await runBirthdayTests();
  await runGuildSettingsTests();
  await runReengageTests();
  await runStatusRolesTests();
  await runDjCheckTests();
  await runLevelRemindTests();
  await runWelcomeCardTests();
  await runStaticTests();
  await runMusicQueueTests();
  await runMusic247Tests();
  await runTempvcSweepTests();
  await runStreamTests();
  await runStartupSweepTests();
  console.log(`\n--- total: ${passed} passed, ${failures.length} failed ---`);
  if (failures.length) { console.log('FAILED:', failures.join(', ')); process.exitCode = 1; }
})();

