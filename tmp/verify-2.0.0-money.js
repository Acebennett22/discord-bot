// Verify script for the 2.0.0 money/XP/games atomicity fixes
// (H-04, H-06, H-07, H-08, H-20, H-21, M-06, M-08, M-29, M-30, M-32,
// M-33, M-37, L-07, L-23, L-26, L-29, L-30, L-31).
//
// Runs the real modules against a stubbed discord.js / config and an
// in-memory fake MySQL layer. The fake enforces the same semantics the
// fixes rely on: guarded UPDATEs only apply when their WHERE clause
// holds (affectedRows 0 otherwise), PK violations raise ER_DUP_ENTRY,
// and withTransaction serializes whole transactions (the way
// SELECT ... FOR UPDATE locks serialize them in InnoDB). Races are
// simulated with Promise.all over the real concurrent entry points.
//
// Usage: node tmp/verify-2.0.0-money.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const fs = require('fs');
const Module = require('module');

const WORKTREE = path.resolve(__dirname, '..');

// ---------------------------------------------------------------- stubs
// Fake time: Date.now() is controllable so cooldown tests are exact.
let fakeNow = Date.parse('2026-12-06T12:00:00Z');
const realDateNow = Date.now;
Date.now = () => fakeNow;
function todayStr() { return new Date(fakeNow).toISOString().slice(0, 10); }

// Minimal discord.js stub: every builder is a chainable no-op that
// records its calls on `._calls` (so tests can inspect embed text).
class Chainable {
  constructor() {
    this._calls = [];
    const proxy = new Proxy(this, {
      get(t, p) {
        if (p === 'toJSON') return () => ({});
        if (p === 'toString') return () => '[embed]';
        if (typeof p === 'string' && p.startsWith('_')) return t[p];
        if (typeof p === 'string' && !(p in t)) return (...args) => { t._calls.push([p, args]); return proxy; };
        const v = t[p];
        return typeof v === 'function' ? v.bind(proxy) : v;
      },
    });
    return proxy;
  }
}
class Collection extends Map {
  filter(fn) { const out = [...this.values()].filter(fn); out.size = out.length; return out; }
  find(fn) { for (const v of this.values()) if (fn(v)) return v; return undefined; }
  map(fn) { return [...this.values()].map(fn); }
}
const discordStub = {
  EmbedBuilder: Chainable,
  ActionRowBuilder: Chainable,
  ButtonBuilder: Chainable,
  ButtonStyle: { Primary: 1, Secondary: 2, Success: 3, Danger: 4 },
  MessageFlags: { Ephemeral: 64 },
  Events: { InteractionCreate: 'interactionCreate', ClientReady: 'ready' },
  SlashCommandBuilder: Chainable,
  PermissionFlagsBits: { Administrator: 8, ManageMessages: 8192, ManageGuild: 32, ManageChannels: 16 },
  ApplicationCommandType: { Message: 3, ChatInput: 1 },
  ActivityType: { Listening: 2 },
  ChannelType: { GuildText: 0 },
  Collection,
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'discord.js') return discordStub;
  return origLoad.apply(this, arguments);
};

// Fake config (bypasses src/utils/config.js, which would exit without
// a real config.json).
const fakeConfig = {
  token: 'test-token', clientId: 'test-client', embedColor: '#5865F2',
  economy: { startingBalance: 100, dailyMin: 100, dailyMax: 500, workMin: 50, workMax: 250, currencyName: 'coins', currencyEmoji: '🪙', heistMinBet: 50, heistMaxBet: 5000, minBet: 10, maxBet: 10000 },
  leveling: { maxLevel: 100, xpPerMessageMin: 15, xpPerMessageMax: 25, cooldownSeconds: 60, voiceXpPerMinute: 2 },
  invites: { minAccountAgeDays: 7 },
  database: {}, music: {}, gameServers: {}, presence: {},
};
function seedModule(relPath, exports) {
  const full = path.join(WORKTREE, relPath);
  require.cache[full] = { id: full, filename: full, loaded: true, exports };
}
seedModule('src/utils/config.js', fakeConfig);

// ---------------------------------------------------------------- fake DB
function dupError() {
  const e = new Error("Duplicate entry for key 'PRIMARY'");
  e.code = 'ER_DUP_ENTRY'; e.errno = 1062; e.sqlMessage = "Duplicate entry for key 'PRIMARY'";
  return e;
}
const T = {
  economy_users: new Map(), economy_transactions: [],
  user_quests: new Set(), giveaways: new Map(), giveaway_entries: new Set(),
  giveaway_bonus: new Map(), giveaway_winners: new Set(),
  counting_settings: new Map(), confessions: new Map(), user_levels: new Map(),
  heists: new Map(), trades: new Map(), rob_attempts: [],
  invite_reward_grants: new Set(), invite_rewards: [], invite_uses: [],
  invites: new Map(), user_invites: new Map(), applications: new Map(),
  application_forms: new Map(), suggestions: new Map(), bookmarks: new Map(),
  countdowns: new Map(), embeds: new Map(), scheduled_events: new Map(),
  xp_boosts: [], xp_shop_items: [], work_jobs: [], user_jobs: new Map(),
  shop_items: [], inventory_items: new Map(), guild_settings: new Map(),
  voice_sessions: [], reports: [], error_logs: [], log_channels: new Map(),
  invite_role_rules: [], user_stats: new Map(), guild_stats: new Map(),
  command_logs: [], daily_deals: [], event_rsvps: [], level_reminders: [],
  xp_boosts_rows: [],
};
let nextId = 1000;
const nowDate = () => new Date(fakeNow);
// failIf(sql, params) -> true makes the next matching statement fail.
const fake = { failIf: null, failOnce: false };
function maybeFail(sql) {
  if (fake.failOnce) { fake.failOnce = false; throw new Error('simulated DB failure'); }
  if (fake.failIf && fake.failIf(sql)) { fake.failIf = null; throw new Error('simulated DB failure'); }
}
function euKey(g, u) { return `${g}:${u}`; }
function ensureUser(g, u, starting = 100) {
  const k = euKey(g, u);
  if (!T.economy_users.has(k)) {
    T.economy_users.set(k, { guild_id: g, user_id: u, balance: starting, bank: 0, last_daily: null, last_work: null, daily_streak: 0, best_streak: 0, last_daily_date: null });
  }
  return T.economy_users.get(k);
}
function okPacket(affectedRows = 1, insertId = 0) { return { affectedRows, insertId }; }

async function route(sql, params = []) {
  params = (params || []).map((p) => (p === undefined ? null : p));
  maybeFail(sql);
  const s = sql.replace(/\s+/g, ' ').trim();
  const has = (frag) => s.includes(frag);

  // -- generic fallbacks for settings reads ---------------------------------
  if (has('FROM guild_premium_settings WHERE guild_id')) return [];
  if (has('FROM guild_settings WHERE guild_id')) {
    const row = T.guild_settings.get(params[0]);
    return row ? [row] : [];
  }
  if (has('FROM log_channels WHERE guild_id')) return [];
  if (has('INSERT INTO log_channels')) return okPacket(1);
  if (has('FROM xp_boosts WHERE guild_id')) return [];

  // -- economy_users ---------------------------------------------------------
  if (has('INSERT INTO economy_users (guild_id, user_id, balance, bank)')) {
    ensureUser(params[0], params[1], params[2]);
    return okPacket(1);
  }
  if (has('SELECT balance, bank, last_daily, last_work FROM economy_users')) {
    const row = T.economy_users.get(euKey(params[0], params[1]));
    return row ? [row] : [];
  }
  if (has('SELECT daily_streak, best_streak, last_daily_date FROM economy_users')) {
    const row = T.economy_users.get(euKey(params[0], params[1]));
    return row ? [{ daily_streak: row.daily_streak, best_streak: row.best_streak, last_daily_date: row.last_daily_date }] : [];
  }
  if (has('UPDATE economy_users SET daily_streak')) {
    const row = T.economy_users.get(euKey(params[3], params[4]));
    if (row) { row.daily_streak = params[0]; row.best_streak = params[1]; row.last_daily_date = params[2]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('UPDATE economy_users SET balance = balance + ? WHERE guild_id = ? AND user_id = ? AND balance + ? >= 0')) {
    const row = T.economy_users.get(euKey(params[1], params[2]));
    if (row && row.balance + params[0] >= 0) { row.balance += params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE economy_users SET last_daily = NOW() WHERE guild_id = ? AND user_id = ? AND (last_daily IS NULL OR last_daily <= NOW() - INTERVAL 24 HOUR)")) {
    const row = T.economy_users.get(euKey(params[0], params[1]));
    if (row && (!row.last_daily || fakeNow - new Date(row.last_daily).getTime() >= 86400000)) { row.last_daily = nowDate(); return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE economy_users SET last_work = NOW() WHERE guild_id = ? AND user_id = ? AND (last_work IS NULL OR last_work <= NOW() - INTERVAL 1 HOUR)")) {
    const row = T.economy_users.get(euKey(params[0], params[1]));
    if (row && (!row.last_work || fakeNow - new Date(row.last_work).getTime() >= 3600000)) { row.last_work = nowDate(); return okPacket(1); }
    return okPacket(0);
  }
  if (has('UPDATE economy_users SET last_daily = ? WHERE guild_id = ? AND user_id = ?')) {
    const row = T.economy_users.get(euKey(params[1], params[2]));
    if (row) { row.last_daily = params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('UPDATE economy_users SET last_work = ? WHERE guild_id = ? AND user_id = ?')) {
    const row = T.economy_users.get(euKey(params[1], params[2]));
    if (row) { row.last_work = params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('SELECT balance FROM economy_users WHERE guild_id = ? AND user_id = ? FOR UPDATE')) {
    const row = T.economy_users.get(euKey(params[0], params[1]));
    return row ? [{ balance: row.balance }] : [];
  }
  if (has('UPDATE economy_users SET balance = balance - ?, bank = bank + ? WHERE guild_id = ? AND user_id = ? AND balance >= ?')) {
    const row = T.economy_users.get(euKey(params[2], params[3]));
    if (row && row.balance >= params[4]) { row.balance -= params[0]; row.bank += params[1]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('UPDATE economy_users SET bank = bank - ?, balance = balance + ? WHERE guild_id = ? AND user_id = ? AND bank >= ?')) {
    const row = T.economy_users.get(euKey(params[2], params[3]));
    if (row && row.bank >= params[4]) { row.bank -= params[0]; row.balance += params[1]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('UPDATE economy_users SET balance = balance - ? WHERE guild_id = ? AND user_id = ?')) {
    const row = T.economy_users.get(euKey(params[1], params[2]));
    if (row) { row.balance -= params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('UPDATE economy_users SET balance = balance + ? WHERE guild_id = ? AND user_id = ?')) {
    const row = T.economy_users.get(euKey(params[1], params[2]));
    if (row) { row.balance += params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('SELECT 1 AS done FROM economy_users WHERE guild_id = ? AND user_id = ? AND DATE(last_daily) = CURDATE()')) {
    const row = T.economy_users.get(euKey(params[0], params[1]));
    if (row?.last_daily && new Date(row.last_daily).toISOString().slice(0, 10) === todayStr()) return [{ done: 1 }];
    return [];
  }
  if (has('SELECT 1 AS done FROM economy_users WHERE guild_id = ? AND user_id = ? AND DATE(last_work) = CURDATE()')) {
    const row = T.economy_users.get(euKey(params[0], params[1]));
    if (row?.last_work && new Date(row.last_work).toISOString().slice(0, 10) === todayStr()) return [{ done: 1 }];
    return [];
  }
  if (has('INSERT INTO economy_transactions')) {
    T.economy_transactions.push({ guild_id: params[0], user_id: params[1], amount: params[2], type: params[3], reason: params[4] });
    return okPacket(1, nextId++);
  }
  if (has('SELECT CURDATE() AS d')) return [{ d: todayStr() }];

  // -- user_quests ------------------------------------------------------------
  if (has('SELECT quest_id FROM user_quests')) {
    const out = [];
    for (const k of T.user_quests) {
      const [g, u, q, d] = k.split('|');
      if (g === params[0] && u === params[1] && d === params[2]) out.push({ quest_id: q });
    }
    return out;
  }
  if (has('INSERT INTO user_quests')) {
    const k = `${params[0]}|${params[1]}|${params[2]}|${params[3]}`;
    if (T.user_quests.has(k)) throw dupError();
    T.user_quests.add(k);
    return okPacket(1, nextId++);
  }
  if (has('DELETE FROM user_quests')) {
    const k = `${params[0]}|${params[1]}|${params[2]}|${params[3]}`;
    return okPacket(T.user_quests.delete(k) ? 1 : 0);
  }

  // -- giveaways --------------------------------------------------------------
  if (has('INSERT INTO giveaways (')) {
    const id = nextId++;
    T.giveaways.set(id, { id, guild_id: params[0], channel_id: params[1], prize: params[2], ends_at: params[3], winners_count: params[4], required_role_id: params[5], min_days_in_server: params[6], min_level: params[7], bonus_role_id: params[8], bonus_entries: params[9], created_by: params[10], status: 'active', message_id: null });
    return okPacket(1, id);
  }
  if (has("SELECT * FROM giveaways WHERE id = ? AND status = 'active'")) {
    const g = T.giveaways.get(+params[0] || params[0]);
    return g && g.status === 'active' ? [g] : [];
  }
  if (has('SELECT * FROM giveaways WHERE id = ? AND guild_id = ?')) {
    const g = T.giveaways.get(+params[0] || params[0]);
    return g && g.guild_id === params[1] ? [g] : [];
  }
  if (has("SELECT * FROM giveaways WHERE status = 'active' AND ends_at <= NOW()")) {
    return [...T.giveaways.values()].filter((g) => g.status === 'active' && new Date(g.ends_at).getTime() <= fakeNow);
  }
  if (has("UPDATE giveaways SET status = 'ended' WHERE id = ? AND status = 'active'")) {
    const g = T.giveaways.get(+params[0] || params[0]);
    if (g && g.status === 'active') { g.status = 'ended'; return okPacket(1); }
    return okPacket(0);
  }
  if (has('UPDATE giveaways SET message_id = ? WHERE id = ?')) {
    const g = T.giveaways.get(+params[1] || params[1]);
    if (g) { g.message_id = params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('SELECT 1 FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?')) {
    return T.giveaway_entries.has(`${params[0]}:${params[1]}`) ? [{ '1': 1 }] : [];
  }
  if (has('INSERT INTO giveaway_entries')) {
    const k = `${params[0]}:${params[1]}`;
    if (T.giveaway_entries.has(k)) throw dupError();
    T.giveaway_entries.add(k);
    return okPacket(1);
  }
  if (has('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?')) {
    return [...T.giveaway_entries].filter((k) => k.startsWith(`${params[0]}:`)).map((k) => ({ user_id: k.split(':')[1] }));
  }
  if (has('SELECT user_id, bonus_entries FROM giveaway_bonus WHERE giveaway_id = ?')) return [];
  if (has('INSERT INTO giveaway_bonus')) return okPacket(1);
  if (has('INSERT IGNORE INTO giveaway_winners')) {
    const k = `${params[0]}:${params[1]}`;
    if (T.giveaway_winners.has(k)) return okPacket(0);
    T.giveaway_winners.add(k);
    return okPacket(1);
  }
  if (has('SELECT user_id FROM giveaway_winners WHERE giveaway_id = ?')) {
    return [...T.giveaway_winners].filter((k) => k.startsWith(`${params[0]}:`)).map((k) => ({ user_id: k.split(':')[1] }));
  }

  // -- counting ---------------------------------------------------------------
  if (has('SELECT * FROM counting_settings WHERE guild_id = ?')) {
    const row = T.counting_settings.get(params[0]);
    // Return a copy, like mysql2 does: a handler that snapshots
    // current_count must not see a racing UPDATE mutate its own read.
    return row ? [{ ...row }] : [];
  }
  if (has('UPDATE counting_settings SET current_count = ?, last_counter_id = ?, highest_count = GREATEST(highest_count, ?) WHERE guild_id = ? AND current_count = ?')) {
    const row = T.counting_settings.get(params[3]);
    if (row && row.current_count === params[4]) {
      row.current_count = params[0]; row.last_counter_id = params[1];
      row.highest_count = Math.max(row.highest_count || 0, params[2]);
      return okPacket(1);
    }
    return okPacket(0);
  }
  if (has('UPDATE counting_settings SET current_count = 0, last_counter_id = NULL WHERE guild_id = ? AND current_count = ?')) {
    const row = T.counting_settings.get(params[0]);
    if (row && row.current_count === params[1]) { row.current_count = 0; row.last_counter_id = null; return okPacket(1); }
    return okPacket(0);
  }

  // -- confessions ------------------------------------------------------------
  if (has('INSERT INTO confessions')) {
    const id = nextId++;
    T.confessions.set(id, { id, guild_id: params[0], user_id: params[1], content: params[2], status: params[3], created_at: nowDate() });
    return okPacket(1, id);
  }
  if (has('SELECT * FROM confessions WHERE id = ? AND guild_id = ?')) {
    const c = T.confessions.get(params[0]);
    return c && c.guild_id === params[1] ? [c] : [];
  }
  if (has('SELECT * FROM confessions WHERE id = ?')) {
    const c = T.confessions.get(params[0]);
    return c ? [c] : [];
  }
  if (has("UPDATE confessions SET status = 'approved', reviewed_by = ? WHERE id = ? AND status = 'pending'")) {
    const c = T.confessions.get(params[1]);
    if (c && c.status === 'pending') { c.status = 'approved'; c.reviewed_by = params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE confessions SET status = 'denied', reviewed_by = ? WHERE id = ? AND status = 'pending'")) {
    const c = T.confessions.get(params[1]);
    if (c && c.status === 'pending') { c.status = 'denied'; c.reviewed_by = params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE confessions SET status = 'pending', reviewed_by = NULL WHERE id = ? AND status = 'approved'")) {
    const c = T.confessions.get(params[0]);
    if (c && c.status === 'approved') { c.status = 'pending'; c.reviewed_by = null; return okPacket(1); }
    return okPacket(0);
  }

  // -- user_levels ------------------------------------------------------------
  if (has('INSERT INTO user_levels (user_id, guild_id, messages) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE messages = messages + 1')) {
    const k = `${params[0]}:${params[1]}`;
    const row = T.user_levels.get(k) || { user_id: params[0], guild_id: params[1], xp: 0, level: 0, messages: 0, last_xp_at: null, prestige: 0 };
    row.messages = (row.messages || 0) + 1;
    T.user_levels.set(k, row);
    return okPacket(1);
  }
  if (has('SELECT prestige FROM user_levels WHERE user_id = ? AND guild_id = ?')) {
    const row = T.user_levels.get(`${params[0]}:${params[1]}`);
    return row ? [{ prestige: row.prestige || 0 }] : [];
  }
  if (has('SELECT xp, level, last_xp_at FROM user_levels WHERE user_id = ? AND guild_id = ? FOR UPDATE')) {
    const row = T.user_levels.get(`${params[0]}:${params[1]}`);
    return row ? [{ xp: row.xp, level: row.level, last_xp_at: row.last_xp_at }] : [];
  }
  if (has('SELECT xp, level FROM user_levels WHERE user_id = ? AND guild_id = ? FOR UPDATE')) {
    const row = T.user_levels.get(`${params[0]}:${params[1]}`);
    return row ? [{ xp: row.xp, level: row.level }] : [];
  }
  if (has('SELECT xp FROM user_levels WHERE user_id = ? AND guild_id = ? FOR UPDATE')) {
    const row = T.user_levels.get(`${params[0]}:${params[1]}`);
    return row ? [{ xp: row.xp }] : [];
  }
  if (has('SELECT xp, level FROM user_levels WHERE user_id = ? AND guild_id = ?')) {
    const row = T.user_levels.get(`${params[0]}:${params[1]}`);
    return row ? [{ xp: row.xp, level: row.level }] : [];
  }
  if (has('SELECT messages FROM user_levels WHERE user_id = ? AND guild_id = ?')) {
    const row = T.user_levels.get(`${params[0]}:${params[1]}`);
    return row ? [{ messages: row.messages || 0 }] : [];
  }
  if (has('SELECT COUNT(*) AS better FROM user_levels WHERE guild_id = ? AND xp > ?')) {
    let n = 0;
    for (const r of T.user_levels.values()) if (r.guild_id === params[0] && r.xp > params[1]) n++;
    return [{ better: n }];
  }
  if (has('INSERT INTO user_levels (user_id, guild_id, xp, level, last_xp_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE xp = VALUES(xp), level = VALUES(level), last_xp_at = CURRENT_TIMESTAMP')) {
    const k = `${params[0]}:${params[1]}`;
    const row = T.user_levels.get(k) || { user_id: params[0], guild_id: params[1], messages: 0, prestige: 0 };
    row.xp = params[2]; row.level = params[3]; row.last_xp_at = nowDate();
    T.user_levels.set(k, row);
    return okPacket(1);
  }
  if (has('INSERT INTO user_levels (user_id, guild_id, xp, level) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE xp = VALUES(xp), level = VALUES(level)')) {
    const k = `${params[0]}:${params[1]}`;
    const row = T.user_levels.get(k) || { user_id: params[0], guild_id: params[1], messages: 0, prestige: 0, last_xp_at: null };
    row.xp = params[2]; row.level = params[3];
    T.user_levels.set(k, row);
    return okPacket(1);
  }
  if (has('UPDATE user_levels SET xp = ?, level = ? WHERE user_id = ? AND guild_id = ?')) {
    const row = T.user_levels.get(`${params[2]}:${params[3]}`);
    if (row) { row.xp = params[0]; row.level = params[1]; return okPacket(1); }
    return okPacket(0);
  }
  if (has('SELECT id, target_level, role_id FROM level_reminders')) return [];
  if (has('UPDATE xp_boosts SET active = 0 WHERE guild_id = ? AND active = 1')) return okPacket(0);
  if (has('INSERT INTO xp_boosts')) {
    const id = nextId++;
    T.xp_boosts.push({ id, guild_id: params[0], multiplier: params[1], ends_at: params[2], created_by: params[3], active: 1 });
    return okPacket(1, id);
  }

  // -- heists -----------------------------------------------------------------
  if (has('INSERT INTO heists')) {
    const id = nextId++;
    T.heists.set(id, { id, guild_id: params[0], channel_id: params[1], bet: params[2], members_json: params[3], status: params[4], created_at: nowDate() });
    return okPacket(1, id);
  }
  if (has('SELECT members_json FROM heists WHERE id = ? FOR UPDATE')) {
    const h = T.heists.get(params[0]);
    if (!h) return [];
    let parsed = h.members_json;
    try { parsed = JSON.parse(h.members_json); } catch {}
    return [{ members_json: parsed }];
  }
  if (has('UPDATE heists SET members_json = ? WHERE id = ?')) {
    const h = T.heists.get(params[1]);
    if (h) { h.members_json = params[0]; return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE heists SET status = 'failed' WHERE id = ?")) {
    const h = T.heists.get(params[0]);
    if (h) { h.status = 'failed'; return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE heists SET status = 'refunded' WHERE id = ? AND status = 'forming'")) {
    const h = T.heists.get(params[0]);
    if (h && h.status === 'forming') { h.status = 'refunded'; return okPacket(1); }
    return okPacket(0);
  }
  if (has("SELECT * FROM heists WHERE status = 'forming'")) {
    return [...T.heists.values()].filter((h) => h.status === 'forming');
  }
  if (has('UPDATE heists SET status = ? WHERE id = ?')) {
    const h = T.heists.get(params[1]);
    if (h) { h.status = params[0]; return okPacket(1); }
    return okPacket(0);
  }

  // -- trades -----------------------------------------------------------------
  if (has('SELECT * FROM trades WHERE id = ?')) {
    const t = T.trades.get(params[0]);
    return t ? [t] : [];
  }
  if (has("UPDATE trades SET status = 'cancelled' WHERE id = ? AND status IN ('pending', 'accepted')")) {
    const t = T.trades.get(params[0]);
    if (t && (t.status === 'pending' || t.status === 'accepted')) { t.status = 'cancelled'; return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE trades SET status = 'accepted' WHERE id = ? AND status = 'pending'")) {
    const t = T.trades.get(params[0]);
    if (t && t.status === 'pending') { t.status = 'accepted'; return okPacket(1); }
    return okPacket(0);
  }
  if (has("UPDATE trades SET status = 'cancelled' WHERE id = ? AND status = 'accepted'")) {
    const t = T.trades.get(params[0]);
    if (t && t.status === 'accepted') { t.status = 'cancelled'; return okPacket(1); }
    return okPacket(0);
  }

  // -- robbery ----------------------------------------------------------------
  if (has('INSERT INTO rob_attempts')) {
    T.rob_attempts.push({ guild_id: params[0], user_id: params[1], target_id: params[2], result: params[3], amount: params[4] });
    return okPacket(1, nextId++);
  }
  if (has('SELECT * FROM rob_attempts WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1')) {
    const rows = T.rob_attempts.filter((r) => r.guild_id === params[0] && r.user_id === params[1]);
    return rows.length ? [rows[rows.length - 1]] : [];
  }

  // -- invites ---------------------------------------------------------------
  if (has('INSERT INTO invites')) return okPacket(1);
  if (has('INSERT INTO invite_uses')) {
    T.invite_uses.push({ guild_id: params[0], invite_code: params[1], inviter_id: params[2], invitee_id: params[3], is_fake: params[4] });
    return okPacket(1, nextId++);
  }
  if (has('FROM invite_uses WHERE guild_id = ? AND inviter_id = ?')) {
    return [{ total: 0, valid: 0, leaves: 0, fake: 0 }];
  }
  if (has('INSERT INTO user_invites')) return okPacket(1);
  if (has('SELECT * FROM user_invites WHERE guild_id = ? AND user_id = ?')) return [];
  if (has('SELECT * FROM invite_role_rules')) return [];
  if (has('SELECT * FROM invite_rewards WHERE guild_id = ? ORDER BY invites_required')) {
    return T.invite_rewards.filter((r) => r.guild_id === params[0]);
  }
  if (has('INSERT IGNORE INTO invite_reward_grants')) {
    const k = `${params[0]}:${params[1]}:${params[2]}`;
    if (T.invite_reward_grants.has(k)) return okPacket(0);
    T.invite_reward_grants.add(k);
    return okPacket(1);
  }
  if (has('DELETE FROM invite_reward_grants')) {
    const k = `${params[0]}:${params[1]}:${params[2]}`;
    return okPacket(T.invite_reward_grants.delete(k) ? 1 : 0);
  }

  // -- applications -----------------------------------------------------------
  if (has('INSERT INTO application_forms')) {
    const id = nextId++;
    T.application_forms.set(id, { id, guild_id: params[0], name: params[1] });
    return okPacket(1, id);
  }
  if (has('INSERT INTO applications')) {
    const id = nextId++;
    T.applications.set(id, { id, form_id: params[0], guild_id: params[1], user_id: params[2], answers: params[3], status: 'pending' });
    return okPacket(1, id);
  }
  if (has('SELECT * FROM applications WHERE id = ? AND guild_id = ?')) {
    const a = T.applications.get(params[0]);
    return a && a.guild_id === params[1] ? [a] : [];
  }
  if (has("UPDATE applications SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = NOW() WHERE id = ? AND status = 'pending'")) {
    const a = T.applications.get(params[3]);
    if (a && a.status === 'pending') { a.status = params[0]; a.reviewed_by = params[1]; return okPacket(1); }
    return okPacket(0);
  }

  // -- suggestions / bookmarks / countdowns / embeds / events ----------------
  if (has('INSERT INTO suggestions')) {
    const id = nextId++;
    T.suggestions.set(id, { id, guild_id: params[0], user_id: params[1], title: params[3], text: params[4], status: 'pending', votes_up: 0, votes_down: 0, created_at: nowDate() });
    return okPacket(1, id);
  }
  if (has('SELECT * FROM suggestions WHERE id = ? AND guild_id = ?')) {
    const row = T.suggestions.get(params[0]);
    return row && row.guild_id === params[1] ? [row] : [];
  }
  if (has('UPDATE suggestions SET message_id = ? WHERE id = ?')) return okPacket(1);
  if (has('INSERT INTO bookmarks')) {
    const id = nextId++;
    T.bookmarks.set(id, { id });
    return okPacket(1, id);
  }
  if (has('INSERT INTO countdowns')) {
    const id = nextId++;
    T.countdowns.set(id, { id, guild_id: params[0], channel_id: params[1], title: params[2], ends_at: params[3], created_by: params[4] });
    return okPacket(1, id);
  }
  if (has('SELECT * FROM countdowns WHERE id = ?')) {
    const row = T.countdowns.get(params[0]);
    return row ? [row] : [];
  }
  if (has('INSERT INTO embeds')) {
    const id = nextId++;
    T.embeds.set(id, { id });
    return okPacket(1, id);
  }
  if (has('INSERT INTO scheduled_events')) {
    const id = nextId++;
    T.scheduled_events.set(id, { id, guild_id: params[0], channel_id: params[1], title: params[2], description: params[3], starts_at: params[4], created_by: params[5], status: 'upcoming' });
    return okPacket(1, id);
  }
  if (has('SELECT * FROM scheduled_events WHERE id = ?')) {
    const row = T.scheduled_events.get(params[0]);
    return row ? [row] : [];
  }

  // -- shop / inventory / jobs ------------------------------------------------
  if (has('SELECT * FROM shop_items WHERE guild_id = ? ORDER BY price ASC')) {
    return T.shop_items.filter((i) => i.guild_id === params[0]);
  }
  if (has('SELECT * FROM shop_items WHERE guild_id = ? AND name = ?')) {
    return T.shop_items.filter((i) => i.guild_id === params[0] && i.name === params[1]);
  }
  if (has('SELECT * FROM shop_items WHERE guild_id = ? AND id = ?')) {
    return T.shop_items.filter((i) => i.guild_id === params[0] && i.id === params[1]);
  }
  if (has('INSERT INTO shop_items')) {
    const id = nextId++;
    T.shop_items.push({ id, guild_id: params[0], name: params[1], description: params[2], price: params[3], emoji: params[4], type: params[5], crate_contents: params[6], created_by: params[7] });
    return okPacket(1, id);
  }
  if (has('FROM daily_deals d JOIN shop_items')) return [];
  if (has('INSERT INTO daily_deals')) {
    T.daily_deals.push({ guild_id: params[0], deal_date: params[1], item_id: params[2] });
    return okPacket(1);
  }
  if (has('INSERT INTO inventory_items')) {
    const k = `${params[0]}:${params[1]}:${params[2]}`;
    const row = T.inventory_items.get(k) || { guild_id: params[0], user_id: params[1], item_id: params[2], quantity: 0 };
    row.quantity += params[3];
    T.inventory_items.set(k, row);
    return okPacket(1);
  }
  if (has('SELECT quantity FROM inventory_items')) {
    const row = T.inventory_items.get(`${params[0]}:${params[1]}:${params[2]}`);
    return row ? [{ quantity: row.quantity }] : [];
  }
  if (has('SELECT j.* FROM user_jobs uj JOIN work_jobs')) return [];
  if (has('INSERT INTO user_jobs')) {
    T.user_jobs.set(`${params[0]}:${params[1]}`, { guild_id: params[0], user_id: params[1], job_id: params[2] });
    return okPacket(1);
  }
  if (has('SELECT * FROM xp_shop_items WHERE guild_id = ? ORDER BY xp_price')) {
    return T.xp_shop_items.filter((i) => i.guild_id === params[0]);
  }

  // -- reports / error logs ----------------------------------------------------
  if (has('INSERT INTO reports')) {
    const id = nextId++;
    T.reports.push({ id, guild_id: params[0] });
    return okPacket(1, id);
  }
  if (has('DELETE FROM error_logs')) return okPacket(T.error_logs.length);

  // -- voice sessions ----------------------------------------------------------
  if (has('INSERT INTO voice_sessions')) {
    T.voice_sessions.push({ guild_id: params[0], user_id: params[1], joined_at: params[2], left_at: params[3], minutes: params[4] });
    return okPacket(1, nextId++);
  }
  if (has('SELECT COALESCE(SUM(minutes), 0) AS total, COUNT(*) AS sessions FROM voice_sessions')) {
    const rows = T.voice_sessions.filter((r) => r.guild_id === params[0] && r.user_id === params[1]);
    return [{ total: rows.reduce((s, r) => s + r.minutes, 0), sessions: rows.length }];
  }

  throw new Error(`fake db: unhandled SQL: ${s.slice(0, 160)}`);
}

// query() swallows errors -> null; queryDetailed() reports them.
const fakeDb = {
  isEnabled: () => true,
  query: async (sql, params = []) => {
    try { return await route(sql, params); } catch { return null; }
  },
  queryDetailed: async (sql, params = []) => {
    try { return { rows: await route(sql, params), error: null }; }
    catch (e) { return { rows: null, error: { code: e.code || null, errno: e.errno || null, sqlMessage: e.message, message: e.message } }; }
  },
  withTransaction: (() => {
    let mutex = Promise.resolve();
    return (fn) => {
      const run = mutex.then(() => fn(async (sql, params = []) => route(sql, params)));
      mutex = run.then(() => undefined, () => undefined);
      return run;
    };
  })(),
};
seedModule('src/utils/database.js', fakeDb);

// ---------------------------------------------------------------- test kit
let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  PASS ${name}`); }
  catch (e) { failed++; failures.push(name); console.log(`  FAIL ${name}: ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg || 'not equal'} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); }
function R(p) { return require(path.join(WORKTREE, p)); }

function fakeInteraction(overrides = {}) {
  const replies = [];
  return {
    replies,
    guild: { id: 'g1', name: 'Test Guild' },
    guildId: 'g1',
    user: { id: 'u1', tag: 'User#1' },
    member: { id: 'u1', roles: { cache: new Map(), add: async () => {} }, permissions: { has: () => true } },
    channel: { id: 'c1', send: async () => ({ id: 'm1', edit: async () => {} }) },
    isButton: () => false, isModalSubmit: () => false,
    reply: async (arg) => { replies.push({ kind: 'reply', arg }); return arg; },
    update: async (arg) => { replies.push({ kind: 'update', arg }); return arg; },
    editReply: async (arg) => { replies.push({ kind: 'editReply', arg }); return arg; },
    deferReply: async () => { replies.push({ kind: 'deferReply' }); },
    ...overrides,
  };
}
function collectText(v, out = []) {
  if (!v) return out;
  if (typeof v === 'string') { out.push(v); return out; }
  if (Array.isArray(v)) { v.forEach((x) => collectText(x, out)); return out; }
  if (typeof v === 'object') {
    if (Array.isArray(v._calls)) {
      for (const [m, args] of v._calls) for (const a of args) collectText(a, out);
    }
    for (const k of Object.keys(v)) { if (k === '_calls') continue; collectText(v[k], out); }
    return out;
  }
  return out;
}
function replyText(interaction) {
  return interaction.replies.map((r) => collectText(r.arg).join(' ')).join(' | ');
}
function seedUser(g, u, balance, bank = 0) {
  const row = ensureUser(g, u);
  row.balance = balance; row.bank = bank;
  return row;
}
function balanceOf(g, u) { return T.economy_users.get(euKey(g, u))?.balance; }

(async () => {
  fakeConfig.ownerId = 'owner1';
  const economy = R('src/utils/economy');

  console.log('== H-06 / M-08: economy core ==');
  await test('H-06 concurrent /pay: only one of two full-balance transfers succeeds', async () => {
    seedUser('g1', 'a', 100); seedUser('g1', 'b', 100);
    const [r1, r2] = await Promise.all([economy.transfer('g1', 'a', 'b', 100), economy.transfer('g1', 'a', 'b', 100)]);
    assert([r1.ok, r2.ok].filter(Boolean).length === 1, `expected exactly one success, got ${JSON.stringify([r1, r2])}`);
    eq(balanceOf('g1', 'a'), 0, 'sender balance');
    eq(balanceOf('g1', 'b'), 200, 'recipient balance');
    eq(T.economy_transactions.filter((t) => t.type === 'pay').length, 2, 'audit rows');
  });
  await test('M-08 addCoins: debit fails cleanly when the balance no longer covers it', async () => {
    seedUser('g1', 'u1', 100);
    eq(await economy.addCoins('g1', 'u1', -150, 'test', 'overdraw'), null, 'addCoins returns null');
    eq(balanceOf('g1', 'u1'), 100, 'balance unchanged');
    const ok = await economy.addCoins('g1', 'u1', -40, 'test', 'ok');
    assert(ok && ok.balance === 60, 'successful debit returns the balance');
  });
  await test('M-06 moveToBank race: two concurrent 80-coin deposits on a 100 balance, one wins', async () => {
    seedUser('g1', 'u1', 100, 0);
    const [r1, r2] = await Promise.all([economy.moveToBank('g1', 'u1', 80), economy.moveToBank('g1', 'u1', 80)]);
    assert([r1.ok, r2.ok].filter(Boolean).length === 1, `expected exactly one success, got ${JSON.stringify([r1, r2])}`);
    eq(balanceOf('g1', 'u1'), 20, 'wallet');
    eq(T.economy_users.get('g1:u1').bank, 80, 'bank');
  });
  await test('M-06 moveFromBank race: two concurrent 80-coin withdrawals on an 80 bank, one wins', async () => {
    seedUser('g1', 'u1', 0, 80);
    const [r1, r2] = await Promise.all([economy.moveFromBank('g1', 'u1', 80), economy.moveFromBank('g1', 'u1', 80)]);
    assert([r1.ok, r2.ok].filter(Boolean).length === 1, 'exactly one success');
    eq(balanceOf('g1', 'u1'), 80, 'wallet');
    eq(T.economy_users.get('g1:u1').bank, 0, 'bank');
  });

  console.log('== M-06: daily / work / rob / casino ==');
  const daily = R('src/commands/economy/daily');
  await test('M-06 /daily double-claim: only one of two concurrent claims pays', async () => {
    seedUser('gd', 'u1', 100);
    const mk = () => fakeInteraction({ user: { id: 'u1', tag: 'U#1' }, guildId: 'gd', guild: { id: 'gd', name: 'T' } });
    const [i1, i2] = [mk(), mk()];
    await Promise.all([daily.execute(i1), daily.execute(i2)]);
    eq(T.economy_transactions.filter((t) => t.type === 'daily').length, 1, 'one daily payment');
    const texts = replyText(i1) + ' ' + replyText(i2);
    assert(texts.includes('Daily reward'), 'one claim succeeds');
    assert(texts.includes('already claimed'), 'the loser is told it was already claimed');
  });
  const work = R('src/commands/economy/work');
  await test('M-06 /work double-claim: only one of two concurrent shifts pays', async () => {
    seedUser('gw', 'u1', 100);
    const mk = () => fakeInteraction({ user: { id: 'u1', tag: 'U#1' }, guildId: 'gw', guild: { id: 'gw', name: 'T' } });
    const [i1, i2] = [mk(), mk()];
    await Promise.all([work.execute(i1), work.execute(i2)]);
    eq(T.economy_transactions.filter((t) => t.type === 'work').length, 1, 'one work payment');
    const texts = replyText(i1) + ' ' + replyText(i2);
    assert(texts.includes('Shift complete'), 'one shift succeeds');
    assert(texts.includes('Still on break'), 'the loser is told they are on break');
  });
  const robbery = R('src/utils/robbery');
  await test('M-06 robbery race: two concurrent robs never overdraw the victim', async () => {
    seedUser('gr', 'victim', 1000); seedUser('gr', 'robber1', 500); seedUser('gr', 'robber2', 500);
    const rand = () => 0; // always succeeds, steals 10% of the (locked) balance
    const [r1, r2] = await Promise.all([
      robbery.attemptRob('gr', 'robber1', 'victim', rand),
      robbery.attemptRob('gr', 'robber2', 'victim', rand),
    ]);
    assert(r1.ok && r2.ok && r1.success && r2.success, 'both robs resolve');
    eq(r1.amount, 100, 'first rob steals 10% of 1000');
    eq(r2.amount, 90, 'second rob steals 10% of the updated 900, not the stale 1000');
    eq(balanceOf('gr', 'victim'), 810, 'victim balance');
    eq(balanceOf('gr', 'robber1'), 600, 'robber 1');
    eq(balanceOf('gr', 'robber2'), 590, 'robber 2');
  });
  const slots = R('src/commands/casino/slots');
  await test('M-06 casino race: the second concurrent bet is rejected, no overdraft', async () => {
    seedUser('gs', 'u-slot', 100);
    const mk = () => {
      const it = fakeInteraction({ user: { id: 'u-slot', tag: 'U#1' }, guildId: 'gs', guild: { id: 'gs', name: 'T' } });
      it.options = { getInteger: (n) => (n === 'bet' ? 60 : null) };
      return it;
    };
    const [i1, i2] = [mk(), mk()];
    await Promise.all([slots.execute(i1), slots.execute(i2)]);
    const texts = replyText(i1) + ' ' + replyText(i2);
    assert(texts.includes('Bet rejected'), 'one game was rejected after the balance moved');
    assert(balanceOf('gs', 'u-slot') >= 40, 'balance never went negative');
  });

  console.log('== H-08: quests ==');
  const quests = R('src/utils/quests');
  await test('H-08 quest double-claim: only one of two concurrent claims pays', async () => {
    seedUser('gq', 'u1', 100);
    T.economy_users.get('gq:u1').last_daily = nowDate(); // satisfies the 'daily-claim' check
    const guild = { id: 'gq' };
    const member = { id: 'u1', user: { bot: false } };
    const [c1, c2] = await Promise.all([
      quests.claimQuest(guild, member, 'daily-claim'),
      quests.claimQuest(guild, member, 'daily-claim'),
    ]);
    assert([c1.ok, c2.ok].filter(Boolean).length === 1, `exactly one claim pays, got ${JSON.stringify([c1, c2])}`);
    eq(T.economy_transactions.filter((t) => t.type === 'quest').length, 1, 'one quest payment');
    eq(T.user_quests.size, 1, 'one claim row');
  });

  console.log('== H-07: heists ==');
  const heist = R('src/utils/heist');
  await test('H-07 heist start: a failed message post takes no bet and leaves no forming row', async () => {
    seedUser('gh', 'starter', 500);
    const it = fakeInteraction({ user: { id: 'starter' }, guildId: 'gh', guild: { id: 'gh' }, channelId: 'ch1' });
    it.channel = { send: async () => { throw new Error('Missing Permissions'); } };
    it.client = {};
    const res = await heist.startHeist(it, 100);
    assert(!res.ok, 'start fails');
    eq(balanceOf('gh', 'starter'), 500, 'no bet taken');
    assert([...T.heists.values()].filter((h) => h.guild_id === 'gh').every((h) => h.status !== 'forming'), 'no forming heist left');
  });
  await test('H-07/M-08 heist join: a double-click pays the buy-in exactly once', async () => {
    seedUser('gh2', 'starter', 500); seedUser('gh2', 'joiner', 500);
    const it = fakeInteraction({ user: { id: 'starter' }, guildId: 'gh2', guild: { id: 'gh2' }, channelId: 'ch1' });
    it.channel = { send: async () => ({ id: 'm1', delete: async () => {}, edit: async () => {} }) };
    it.client = {};
    const started = await heist.startHeist(it, 100);
    assert(started.ok, 'heist starts');
    eq(balanceOf('gh2', 'starter'), 400, 'starter paid once');
    const mkJoin = () => fakeInteraction({
      user: { id: 'joiner' }, guildId: 'gh2',
      guild: { id: 'gh2', channels: { cache: new Map(), fetch: async () => null } },
    });
    const [j1, j2] = await Promise.all([heist.joinHeist(mkJoin(), started.heistId), heist.joinHeist(mkJoin(), started.heistId)]);
    assert([j1.ok, j2.ok].filter(Boolean).length === 1, `exactly one join pays, got ${JSON.stringify([j1, j2])}`);
    eq(balanceOf('gh2', 'joiner'), 400, 'joiner paid exactly once');
    const members = JSON.parse(T.heists.get(started.heistId).members_json);
    eq(members.length, 2, 'two members recorded');
    // Keep the sweep test isolated: this heist is still forming in
    // reality, but the sweep test seeds its own orphans.
    T.heists.get(started.heistId).status = 'active';
  });
  await test('H-07 startup sweep: orphaned forming heists refund paid members only', async () => {
    seedUser('gh3', 'u1', 500); seedUser('gh3', 'u2', 500);
    T.heists.set(9001, { id: 9001, guild_id: 'gh3', channel_id: 'ch1', bet: 100, members_json: JSON.stringify(['u1', 'u2']), status: 'forming', created_at: nowDate() });
    T.heists.set(9002, { id: 9002, guild_id: 'gh3', channel_id: 'ch1', bet: 100, members_json: JSON.stringify([]), status: 'forming', created_at: nowDate() });
    const swept = await heist.sweepOrphanedHeists({ channels: { fetch: async () => null } });
    eq(swept.heists, 2, 'two orphaned heists swept');
    eq(swept.refunded, 2, 'two buy-ins refunded (the empty row refunds nobody)');
    eq(balanceOf('gh3', 'u1'), 600, 'u1 refunded');
    eq(balanceOf('gh3', 'u2'), 600, 'u2 refunded');
    eq(T.heists.get(9001).status, 'refunded', 'row 9001 marked refunded');
    eq(T.heists.get(9002).status, 'refunded', 'row 9002 marked refunded');
  });

  console.log('== H-20 / H-21 / M-37 / L-26: giveaways ==');
  const giveaways = R('src/utils/giveaways');
  function seedGiveaway(id, guildId, endsAtMs, entries) {
    T.giveaways.set(id, { id, guild_id: guildId, channel_id: 'ch1', message_id: 'm' + id, host_id: 'host', prize: 'Test Prize', winners_count: 1, status: 'active', ends_at: new Date(endsAtMs).toISOString(), bonus_role_id: null, bonus_entries: 0, created_at: nowDate() });
    for (const e of entries) T.giveaway_entries.add(`${id}:${e}`);
    return { id, guild_id: guildId, channel_id: 'ch1', message_id: 'm' + id, host_id: 'host', prize: 'Test Prize', winners_count: 1, status: 'active', ends_at: new Date(endsAtMs).toISOString(), bonus_role_id: null, bonus_entries: 0 };
  }
  const fakeClient = { channels: { fetch: async () => null } };
  await test('H-20 giveaway end race: two concurrent ends, exactly one picks winners', async () => {
    seedGiveaway(7001, 'gG1', fakeNow - 1000, ['w1', 'w2']);
    const g = T.giveaways.get(7001);
    const [r1, r2] = await Promise.all([
      giveaways.endGiveaway(fakeClient, g),
      giveaways.endGiveaway(fakeClient, g),
    ]);
    assert([r1, r2].filter((r) => r !== null).length === 1, `exactly one end returns winners, got ${JSON.stringify([r1, r2])}`);
    eq(T.giveaway_winners.size, 1, 'exactly one winner recorded');
    eq(T.giveaways.get(7001).status, 'ended', 'giveaway is ended');
  });
  await test('H-20 checker overlap: two concurrent checkEndedGiveaways runs end once', async () => {
    seedGiveaway(7005, 'gG5', fakeNow - 1000, ['w1']);
    await Promise.all([giveaways.checkEndedGiveaways(fakeClient), giveaways.checkEndedGiveaways(fakeClient)]);
    eq(T.giveaways.get(7005).status, 'ended', 'ended');
    eq([...T.giveaway_winners].filter((k) => k.startsWith('7005:')).length, 1, 'one winner');
  });
  const giveawayInteraction = R('src/events/giveawayInteraction');
  await test('H-21 giveaway entry race: the loser gets "Already entered", one entry row', async () => {
    seedGiveaway(7003, 'gG3', fakeNow + 60000, ['host']);
    const mk = () => {
      const it = fakeInteraction({ user: { id: 'entrant', tag: 'E#1' }, guildId: 'gG3', guild: { id: 'gG3' }, isButton: () => true });
      it.customId = 'giveaway_enter:7003';
      return it;
    };
    const [i1, i2] = [mk(), mk()];
    await Promise.all([giveawayInteraction.execute(i1), giveawayInteraction.execute(i2)]);
    eq([...T.giveaway_entries].filter((k) => k.startsWith('7003:')).length, 2, 'one new entry row (host seed + entrant)');
    const texts = replyText(i1) + ' ' + replyText(i2);
    assert(texts.includes('Entered!'), 'one entrant is welcomed');
    assert(texts.includes('Already entered'), 'the loser is told they already entered');
  });
  await test('M-37 reroll: previous winners are excluded until the whole pool has won', async () => {
    seedGiveaway(7002, 'gG2', fakeNow - 1000, ['u1', 'u2', 'u3']);
    const g = T.giveaways.get(7002);
    const r1 = await giveaways.endGiveaway(fakeClient, g);
    assert(r1 && r1.length === 1, 'first end picks one winner');
    const first = r1[0];
    const r2 = await giveaways.endGiveaway(fakeClient, g, { reroll: true });
    assert(r2 && r2.length === 1 && r2[0] !== first, `reroll excludes the first winner, got ${JSON.stringify(r2)}`);
    const r3 = await giveaways.endGiveaway(fakeClient, g, { reroll: true });
    assert(r3 && r3.length === 1 && r3[0] !== first && r3[0] !== r2[0], 'second reroll excludes both previous winners');
    const r4 = await giveaways.endGiveaway(fakeClient, g, { reroll: true });
    assert(r4 && r4.length === 1, 'fallback: when everyone has won, the pool resets to full');
  });
  await test('L-26 giveaway embed: Nitro line only when a booster role exists', async () => {
    const noRole = giveaways.giveawayEmbed({ id: 1, prize: 'P', ends_at: new Date(fakeNow + 60000).toISOString(), bonus_role_id: 'role1', bonus_entries: 2 }, 0, false);
    const descNoRole = collectText(noRole).join(' ');
    assert(!descNoRole.includes('Nitro'), `no Nitro line without a booster role, got: ${descNoRole}`);
    const withRole = giveaways.giveawayEmbed({ id: 1, prize: 'P', ends_at: new Date(fakeNow + 60000).toISOString(), bonus_role_id: 'role1', bonus_entries: 2 }, 0, true);
    const descWithRole = collectText(withRole).join(' ');
    assert(descWithRole.includes('Nitro'), 'Nitro line shown when a booster role is configured');
  });

  console.log('== M-29: counting ==');
  const counting = R('src/utils/counting');
  function countingMessage(num, guildId, author, channel) {
    const user = { id: author, bot: false };
    const message = {
      id: 'm' + author + num + fakeNow, author: user, guild: { id: guildId }, guildId,
      channel, channelId: channel.id, content: String(num), react: async () => {}, reply: async () => {}, delete: async () => { channel.deleted = (channel.deleted || 0) + 1; },
    };
    return message;
  }
  await test('M-29 counting race: two correct numbers at once, only one counts', async () => {
    const sent = [];
    const channel = { id: 'ch-count', send: async (arg) => { sent.push(arg); return {}; } };
    T.counting_settings.set('gC1', { guild_id: 'gC1', channel_id: 'ch-count', current_count: 4, enabled: true });
    const [r1, r2] = await Promise.all([
      counting.handleCountingMessage(countingMessage(5, 'gC1', 'alice', channel)),
      counting.handleCountingMessage(countingMessage(5, 'gC1', 'bob', channel)),
    ]);
    assert([r1, r2].sort().join(',') === 'counted,ignored', `one counted, one ignored, got ${r1}/${r2}`);
    eq(T.counting_settings.get('gC1').current_count, 5, 'count advanced exactly once');
  });
  await test('M-29 counting ruin race: two wrong numbers at once, only one ruin', async () => {
    const sent = [];
    const channel = { id: 'ch-count', send: async (arg) => { sent.push(arg); return {}; } };
    T.counting_settings.set('gC2', { guild_id: 'gC2', channel_id: 'ch-count', current_count: 5, enabled: true });
    const [r1, r2] = await Promise.all([
      counting.handleCountingMessage(countingMessage(9, 'gC2', 'alice', channel)),
      counting.handleCountingMessage(countingMessage(8, 'gC2', 'bob', channel)),
    ]);
    assert([r1, r2].sort().join(',') === 'ignored,ruined', `one ruined, one ignored, got ${r1}/${r2}`);
    eq(T.counting_settings.get('gC2').current_count, 0, 'count reset exactly once');
    eq(sent.length, 1, 'one ruin embed sent');
  });

  console.log('== M-30: leveling ==');
  const leveling = R('src/utils/leveling');
  await test('M-30 voice XP race: two concurrent 10-minute sessions both add XP', async () => {
    const guild = { id: 'gV1' };
    const member = { id: 'u1', user: { bot: false } };
    const [a, b] = await Promise.all([
      leveling.awardVoiceXp(guild, member, 10),
      leveling.awardVoiceXp(guild, member, 10),
    ]);
    eq(T.user_levels.get('u1:gV1').xp, 40, `20 XP per 10-min session, 40 total, got ${JSON.stringify([a, b])}`);
  });
  await test('M-30 message XP race: two concurrent awards at the same instant, only one pays (cooldown)', async () => {
    // awardXp takes a message and returns null unless a level-up happens,
    // so the race is observed on the row: one 15-25 XP gain, not two.
    function xpMessage() {
      return {
        author: { id: 'u1', bot: false }, guildId: 'gV2',
        guild: { id: 'gV2', roles: { cache: new Map() }, channels: { cache: new Map(), fetch: async () => null } },
        member: { id: 'u1', roles: { cache: new Map(), add: async () => {} } },
        channel: { id: 'ch1', send: async () => {} },
      };
    }
    await Promise.all([leveling.awardXp(xpMessage()), leveling.awardXp(xpMessage())]);
    const firstXp = T.user_levels.get('u1:gV2').xp;
    assert(firstXp >= 15 && firstXp <= 25, `exactly one gain lands (15-25 XP), got ${firstXp}`);
    fakeNow += 61000; // past the 60s cooldown
    await leveling.awardXp(xpMessage());
    const total = T.user_levels.get('u1:gV2').xp;
    assert(total >= 30 && total <= 50, `second gain lands after the cooldown (30-50 XP total), got ${total}`);
  });

  console.log('== M-32 / L-29: invite tracker ==');
  const inviteTracker = R('src/utils/inviteTracker');
  await test('M-32 vanity attribution: snapshot taken before the refresh, so a vanity join is recognised', async () => {
    const guild = {
      id: 'gI1',
      vanityURLCode: 'cool', invites: { fetch: async () => new Map([['abc', { code: 'abc', uses: 3, inviter: { id: 'inv1', tag: 'I#1' } }]]) },
      fetchVanityData: async () => ({ uses: 3 }),
    };
    // refreshGuildInvites itself primes the internal vanityCache (uses 3).
    await inviteTracker.refreshGuildInvites(guild);
    guild.fetchVanityData = async () => ({ uses: 5 }); // two vanity joins since the snapshot
    const member = { id: 'newbie', guild, user: { createdAt: new Date(fakeNow - 86400000 * 30) } };
    const res = await inviteTracker.recordJoin(member);
    eq(res.vanity, true, 'vanity join detected');
    eq(res.inviteCode, 'vanity', 'code is vanity');
  });
  await test('L-29 simultaneous joins are documented as a known limitation', async () => {
    const fs = require('fs');
    const src = fs.readFileSync(path.join(WORKTREE, 'src/utils/inviteTracker.js'), 'utf8');
    assert(src.includes('Known limitation (L-29)'), 'inviteTracker.js documents L-29');
  });

  console.log('== M-33: confessions ==');
  const confessionInteraction = R('src/events/confessionInteraction');
  function seedConfession(id, guildId, channelId, authorId) {
    T.confessions.set(id, { id, guild_id: guildId, author_id: authorId, content: 'test secret', status: 'pending', reviewed_by: null, created_at: nowDate() });
    T.guild_settings.set(guildId, { guild_id: guildId, confessions_channel_id: channelId, confessions_enabled: true, confessions_anon_id: 1 });
  }
  await test('M-33 confession double-approve: the post goes out exactly once', async () => {
    seedConfession(8001, 'gCf1', 'ch-conf', 'author1');
    let sends = 0;
    const channel = { id: 'ch-conf', isTextBased: () => true, send: async () => { sends += 1; return {}; } };
    const mk = () => {
      const it = fakeInteraction({ user: { id: 'mod1', tag: 'M#1' }, guildId: 'gCf1', guild: { id: 'gCf1', channels: { cache: new Map(), fetch: async () => channel } }, channelId: 'ch-conf', isButton: () => true });
      it.customId = 'confess_approve:8001';
      it.memberPermissions = { has: () => true };
      it.client = { channels: { fetch: async () => channel } };
      return it;
    };
    const [i1, i2] = [mk(), mk()];
    await Promise.all([confessionInteraction.execute(i1), confessionInteraction.execute(i2)]);
    eq(sends, 1, 'confession posted exactly once');
    eq(T.confessions.get(8001).status, 'approved', 'status approved');
    const texts = replyText(i1) + ' ' + replyText(i2);
    assert(texts.includes('Already reviewed'), 'the loser is told it was already reviewed');
  });
  await test('M-33 confession post failure: status rolls back to pending so it can be retried', async () => {
    seedConfession(8002, 'gCf2', 'ch-conf2', 'author2');
    const channel = { id: 'ch-conf2', isTextBased: () => true, send: async () => { throw new Error('Missing Permissions'); } };
    const it = fakeInteraction({ user: { id: 'mod1', tag: 'M#1' }, guildId: 'gCf2', guild: { id: 'gCf2', channels: { cache: new Map(), fetch: async () => channel } }, channelId: 'ch-conf2', isButton: () => true });
    it.customId = 'confess_approve:8002';
    it.memberPermissions = { has: () => true };
    it.client = { channels: { fetch: async () => channel } };
    await confessionInteraction.execute(it);
    eq(T.confessions.get(8002).status, 'pending', 'status rolled back to pending');
    assert(replyText(it).includes('Could not post'), 'mod is told the post failed');
  });

  console.log('== L-30: invite rewards ==');
  const inviteRewards = R('src/utils/inviteRewards');
  await test('L-30 invite reward race: two concurrent checks grant the coins exactly once', async () => {
    seedUser('gR1', 'inv1', 100);
    T.invite_rewards.push({ guild_id: 'gR1', invites_required: 1, reward_type: 'coins', role_id: null, coins: 50 });
    const member = { id: 'inv1', roles: { cache: new Map() }, send: async () => {} };
    const guild = { id: 'gR1', name: 'T', members: { cache: new Map([['inv1', member]]), fetch: async () => null }, roles: { cache: new Map() }, channels: { cache: new Map(), fetch: async () => null } };
    const [g1, g2] = await Promise.all([
      inviteRewards.checkInviteRewards(guild, 'inv1', 3),
      inviteRewards.checkInviteRewards(guild, 'inv1', 3),
    ]);
    eq(g1.length + g2.length, 1, `exactly one grant, got ${JSON.stringify([g1, g2])}`);
    eq(balanceOf('gR1', 'inv1'), 150, 'coins paid exactly once');
    eq(T.invite_reward_grants.size, 1, 'one grant row');
  });
  await test('L-30 invite reward credit failure: no grant row is kept, balance untouched', async () => {
    seedUser('gR2', 'inv1', 100);
    T.invite_rewards.push({ guild_id: 'gR2', invites_required: 1, reward_type: 'coins', role_id: null, coins: 50 });
    const member = { id: 'inv1', roles: { cache: new Map() }, send: async () => {} };
    const guild = { id: 'gR2', name: 'T', members: { cache: new Map([['inv1', member]]), fetch: async () => null }, roles: { cache: new Map() }, channels: { cache: new Map(), fetch: async () => null } };
    fake.failIf = (s) => s.includes('UPDATE economy_users SET balance = balance + ?');
    const granted = await inviteRewards.checkInviteRewards(guild, 'inv1', 3);
    eq(granted.length, 0, 'nothing granted when the credit fails');
    eq([...T.invite_reward_grants].filter((k) => k.startsWith('gR2:')).length, 0, 'claim released — no grant row kept');
    eq(balanceOf('gR2', 'inv1'), 100, 'balance unchanged');
  });

  console.log('== L-31: applications ==');
  const applications = R('src/utils/applications');
  await test('L-31 application review race: role granted and DM sent exactly once', async () => {
    T.applications.set(6001, { id: 6001, form_id: 1, guild_id: 'gA1', user_id: 'applicant1', answers: '[]', status: 'pending', created_at: nowDate() });
    const form = { id: 1, name: 'Staff', role_to_grant: 'role-staff' };
    let roleAdds = 0; let dms = 0;
    const applicant = { id: 'applicant1', roles: { add: async () => { roleAdds += 1; } }, send: async () => { dms += 1; } };
    const guild = { id: 'gA1', members: { fetch: async () => applicant } };
    const app = T.applications.get(6001);
    const [r1, r2] = await Promise.all([
      applications.reviewApplication(guild, form, { ...app }, 'accepted', { id: 'mod1' }, null),
      applications.reviewApplication(guild, form, { ...app }, 'accepted', { id: 'mod2' }, null),
    ]);
    assert([r1.ok, r2.ok].filter(Boolean).length === 1, `exactly one review succeeds, got ${JSON.stringify([r1, r2])}`);
    eq(roleAdds, 1, 'role granted once');
    eq(dms, 1, 'DM sent once');
  });

  console.log('== M-08: unchecked insertIds ==');
  const suggestions = R('src/utils/suggestions');
  const bookmarks = R('src/utils/bookmarks');
  const customEmbeds = R('src/utils/customEmbeds');
  const scheduledEvents = R('src/utils/scheduledEvents');
  const countdowns = R('src/utils/countdowns');
  const confessions = R('src/utils/confessions');
  await test('M-08 failed INSERTs return null instead of a phantom id', async () => {
    const cases = [
      ['createSuggestion', 'INSERT INTO suggestions', () => suggestions.createSuggestion('gM', 'u1', 'ch1', 'Title', 'text')],
      ['createForm', 'INSERT INTO application_forms', () => applications.createForm({ guildId: 'gM', name: 'F', description: '', questions: ['Q1'], roleToGrant: null, reviewChannelId: null, createdBy: 'u1' })],
      ['submitApplication', 'INSERT INTO applications', () => applications.submitApplication({ id: 1, guild_id: 'gM' }, 'u1', ['a1'])],
      ['addBookmark', 'INSERT INTO bookmarks', () => bookmarks.addBookmark('gM', 'u1', { id: 'm1', channelId: 'ch1' }, 'note')],
      ['saveEmbed', 'INSERT INTO embeds', () => customEmbeds.saveEmbed('gM', 'ch1', 'm1', { title: 'T' }, 'u1')],
      ['createEvent', 'INSERT INTO scheduled_events', () => scheduledEvents.createEvent('gM', 'ch1', 'Party', 'desc', new Date(fakeNow + 3600000), 'u1')],
      ['startBoost', 'INSERT INTO xp_boosts', () => leveling.startBoost('gM', 2, 3600000, 'u1')],
      ['createCountdown', 'INSERT INTO countdowns', () => countdowns.createCountdown('gM', 'ch1', 'X', new Date(fakeNow + 3600000), 'u1')],
    ];
    for (const [name, frag, fn] of cases) {
      fake.failIf = (s) => s.includes(frag);
      const res = await fn();
      eq(res, null, `${name} returns null when its INSERT fails`);
    }
    T.guild_settings.set('gC9', { guild_id: 'gC9', confessions_enabled: true, confessions_channel_id: 'ch1', confessions_require_approval: true });
    fake.failIf = (s) => s.includes('INSERT INTO confessions');
    const conf = await confessions.submitConfession({ channels: { fetch: async () => null } }, 'gC9', 'u1', 'a secret');
    eq(conf.ok, false, 'submitConfession reports failure instead of a phantom confession');
  });
  const reportCmd = R('src/commands/moderation/report');
  await test('M-08 /report: failed save says "Database unavailable", success says "Report filed"', async () => {
    const mk = () => fakeInteraction({
      user: { id: 'reporter', tag: 'R#1' }, guildId: 'gRp', guild: { id: 'gRp', name: 'T', channels: { cache: new Map(), fetch: async () => null } },
      options: {
        getSubcommand: () => 'submit',
        getUser: () => ({ id: 'bad1', tag: 'Bad#1', bot: false }),
        getString: (n) => (n === 'reason' ? 'spam' : null),
        getBoolean: () => false, getInteger: () => null,
      },
    });
    fake.failIf = (s) => s.includes('INSERT INTO reports');
    const bad = mk();
    await reportCmd.execute(bad);
    assert(replyText(bad).includes('Database unavailable'), `failed report says so, got: ${replyText(bad)}`);
    const good = mk();
    await reportCmd.execute(good);
    assert(replyText(good).includes('Report filed'), `saved report confirms, got: ${replyText(good)}`);
  });
  const errorsClear = R('src/commands/staff/errors-clear');
  await test('M-08 /errors-clear: reports the real deleted count', async () => {
    T.error_logs.push({ id: 1, resolved: 1 }, { id: 2, resolved: 1 }, { id: 3, resolved: 1 });
    const it = fakeInteraction({
      user: { id: 'owner1', tag: 'O#1' }, guildId: 'g1',
      options: { getBoolean: () => true, getString: () => 'resolved', getSubcommand: () => '', getUser: () => null, getInteger: () => null },
    });
    await errorsClear.execute(it);
    assert(replyText(it).includes('Removed 3'), `reply names the count, got: ${replyText(it)}`);
  });
  const giveawayCmd = R('src/commands/giveaways/giveaway');
  await test('M-08 /giveaway start: failed save says "Database unavailable", no undefined id', async () => {
    fake.failIf = (s) => s.includes('INSERT INTO giveaways');
    const it = fakeInteraction({
      user: { id: 'host1', tag: 'H#1' }, guildId: 'gG9', guild: { id: 'gG9', name: 'T' },
      options: {
        getSubcommand: () => 'start',
        getString: (n) => (n === 'duration' ? '10m' : n === 'prize' ? 'Test Prize' : null),
        getInteger: () => null, getRole: () => null, getChannel: () => null, getBoolean: () => false, getUser: () => null,
      },
    });
    await giveawayCmd.execute(it);
    const text = replyText(it);
    assert(text.includes('Database unavailable'), `failed giveaway says so, got: ${text}`);
    assert(!text.includes('undefined'), 'no undefined id leaks into the reply');
  });

  console.log('== H-04: dead buttons ==');
  let tradeMode = 'plain-fail';
  seedModule('src/utils/trading.js', {
    describeOffer: async () => '10 coins',
    executeTrade: async (trade) => {
      if (tradeMode === 'race-completed') { T.trades.get(trade.id).status = 'completed'; return { ok: false, error: 'boom' }; }
      return { ok: false, error: 'boom' };
    },
  });
  const tradeInteraction = R('src/events/tradeInteraction');
  const blackjackInteraction = R('src/events/blackjackInteraction');
  await test('H-04 both handlers listen on interactionCreate', async () => {
    eq(tradeInteraction.name, 'interactionCreate', 'trade handler event name');
    eq(blackjackInteraction.name, 'interactionCreate', 'blackjack handler event name');
  });
  await test('H-04 failed confirm never overwrites a just-completed trade', async () => {
    T.trades.set(5001, { id: 5001, guild_id: 'gT1', proposer_id: 'u-prop', partner_id: 'u-part', proposer_offer: 'a', partner_offer: 'b', status: 'accepted' });
    tradeMode = 'race-completed';
    const it = fakeInteraction({ user: { id: 'u-prop', tag: 'P#1' }, guildId: 'gT1', isButton: () => true });
    it.customId = 'trade:confirm:5001';
    await tradeInteraction.execute(it);
    eq(T.trades.get(5001).status, 'completed', 'completed trade stays completed');
  });
  await test('H-04 plain failed confirm cancels the still-accepted trade', async () => {
    T.trades.set(5002, { id: 5002, guild_id: 'gT1', proposer_id: 'u-prop', partner_id: 'u-part', proposer_offer: 'a', partner_offer: 'b', status: 'accepted' });
    tradeMode = 'plain-fail';
    const it = fakeInteraction({ user: { id: 'u-prop', tag: 'P#1' }, guildId: 'gT1', isButton: () => true });
    it.customId = 'trade:confirm:5002';
    await tradeInteraction.execute(it);
    eq(T.trades.get(5002).status, 'cancelled', 'failed trade is cancelled');
  });

  console.log('== L-07: blackjack double-settle ==');
  const bj = R('src/utils/blackjack');
  const bjHandler = R('src/events/blackjackInteraction');
  const casino = R('src/utils/casino');
  function rigGame(guildId, userId, deck) {
    const game = bj.createGame({ guildId, userId, bet: 100 });
    game.player = [{ rank: 'K', suit: '♠' }, { rank: 'Q', suit: '♥' }]; // 20
    game.dealer = [{ rank: '5', suit: '♠' }, { rank: '6', suit: '♥' }]; // 11
    game.deck = deck;
    return game;
  }
  function bjInteraction(action, game, userId) {
    const it = fakeInteraction({ user: { id: userId, tag: 'B#1' }, guildId: game.guildId, isButton: () => true });
    it.customId = `blackjack:${action}:${game.id}`;
    return it;
  }
  await test('L-07 double hit on 21: one payout only', async () => {
    seedUser('gB1', 'u-bj', 1000);
    await economy.addCoins('gB1', 'u-bj', -100, 'casino_bet', 'Blackjack stake');
    const game = rigGame('gB1', 'u-bj', [{ rank: '4', suit: '♦' }, { rank: '3', suit: '♥' }, { rank: 'A', suit: '♠' }]);
    const [i1, i2] = [bjInteraction('hit', game, 'u-bj'), bjInteraction('hit', game, 'u-bj')];
    await Promise.all([bjHandler.execute(i1), bjHandler.execute(i2)]);
    eq(balanceOf('gB1', 'u-bj'), 1100, '1000 - 100 stake + one 200 win');
    eq(T.economy_transactions.filter((t) => t.guild_id === 'gB1' && t.type === 'casino_win').length, 1, 'one win audit row');
    const texts = replyText(i1) + ' ' + replyText(i2);
    assert(texts.includes('Game over'), 'the loser is told the hand is over');
  });
  await test('L-07 double stand: one payout only', async () => {
    seedUser('gB2', 'u-bj', 1000);
    await economy.addCoins('gB2', 'u-bj', -100, 'casino_bet', 'Blackjack stake');
    const game = rigGame('gB2', 'u-bj', [{ rank: '4', suit: '♦' }, { rank: '3', suit: '♥' }]);
    const [i1, i2] = [bjInteraction('stand', game, 'u-bj'), bjInteraction('stand', game, 'u-bj')];
    await Promise.all([bjHandler.execute(i1), bjHandler.execute(i2)]);
    eq(balanceOf('gB2', 'u-bj'), 1100, '1000 - 100 stake + one 200 win');
    eq(T.economy_transactions.filter((t) => t.guild_id === 'gB2' && t.type === 'casino_win').length, 1, 'one win audit row');
  });

  console.log('== L-23: voice XP ==');
  const voiceXp = R('src/utils/voiceXp');
  await test('L-23 zero-minute voice session is not stored', async () => {
    T.guild_settings.set('gV9', { guild_id: 'gV9', voice_xp_per_minute: 5 });
    const member = { id: 'u-voice', user: { bot: false }, voice: { deaf: false, mute: false }, guild: { id: 'gV9', afkChannelId: null } };
    const channel = { id: 'vc1', members: { filter: () => ({ size: 1 }) } };
    const guild = { id: 'gV9' };
    await voiceXp.handleVoiceState({ member, guild, channel: null }, { member, guild, channel });
    await voiceXp.handleVoiceState({ member, guild, channel }, { member, guild, channel: null });
    eq(T.voice_sessions.length, 0, 'no session row for an instant join/leave');
  });
  await test('L-23 /voicetime XP uses the same per-guild rate as the award', async () => {
    const member = { id: 'u-voice', user: { bot: false }, voice: { deaf: false, mute: false }, guild: { id: 'gV9', afkChannelId: null } };
    const channel = { id: 'vc1', members: { filter: () => ({ size: 1 }) } };
    const guild = { id: 'gV9' };
    await voiceXp.handleVoiceState({ member, guild, channel: null }, { member, guild, channel });
    fakeNow += 600000; // 10 minutes of qualifying voice time
    await voiceXp.handleVoiceState({ member, guild, channel }, { member, guild, channel: null });
    eq(T.voice_sessions.length, 1, 'one session stored');
    eq(T.voice_sessions[0].minutes, 10, '10 minutes recorded');
    const stats = await voiceXp.getVoiceStats('gV9', 'u-voice');
    eq(stats.totalMinutes, 10, 'total minutes');
    eq(stats.sessions, 1, 'session count');
    eq(stats.xp, 50, '10 min x 5/min guild rate = 50 XP (not the 2/min default)');
  });

  console.log('== M-08: shop / jobs / XP shop ==');
  const inventory = R('src/utils/inventory');
  const workJobs = R('src/utils/workJobs');
  const xpShop = R('src/utils/xpShop');
  await test('M-08 buyItem: insufficient funds buy nothing', async () => {
    seedUser('gS1', 'u-shop', 50);
    const it = fakeInteraction({ user: { id: 'u-shop', tag: 'S#1' }, guildId: 'gS1' });
    const res = await inventory.buyItem(it, { id: 1, name: 'Test Item', type: 'item', price: 100 }, 1);
    assert(!res.ok, 'buy rejected');
    eq(balanceOf('gS1', 'u-shop'), 50, 'balance unchanged');
  });
  await test('M-08 buyItem: a debit that fails mid-purchase grants no item', async () => {
    seedUser('gS2', 'u-shop', 500);
    const it = fakeInteraction({ user: { id: 'u-shop', tag: 'S#1' }, guildId: 'gS2' });
    fake.failIf = (s) => s.includes('UPDATE economy_users SET balance = balance + ?');
    const res = await inventory.buyItem(it, { id: 1, name: 'Test Item', type: 'item', price: 100 }, 1);
    assert(!res.ok, 'buy rejected when the debit fails');
    eq(balanceOf('gS2', 'u-shop'), 500, 'balance unchanged');
    eq([...T.inventory_items.values()].filter((i) => i.guild_id === 'gS2').length, 0, 'no inventory row');
  });
  await test('M-08 buyJob: too-expensive job unlocks nothing; failed debit unlocks nothing', async () => {
    seedUser('gS3', 'u-job', 100);
    const job = { id: 1, name: 'Miner', cost: 200, required_level: 0 };
    const r1 = await workJobs.buyJob('gS3', 'u-job', job, 0);
    assert(!r1.ok, 'too-expensive job rejected');
    assert(!T.user_jobs.has('gS3:u-job'), 'no job row');
    seedUser('gS4', 'u-job', 500);
    fake.failIf = (s) => s.includes('UPDATE economy_users SET balance = balance + ?');
    const r2 = await workJobs.buyJob('gS4', 'u-job', job, 0);
    assert(!r2.ok, 'job rejected when the debit fails');
    eq(balanceOf('gS4', 'u-job'), 500, 'balance unchanged');
    assert(!T.user_jobs.has('gS4:u-job'), 'no job row');
  });
  await test('M-08 buyShopRole: failed role grant refunds the XP', async () => {
    T.xp_shop_items.push({ guild_id: 'gS5', role_id: 'role1', xp_price: 100, name: 'VIP' });
    const role = { id: 'role1', name: 'VIP', position: 1 };
    const guild = { id: 'gS5', roles: { cache: new Map([['role1', role]]) }, members: { me: { roles: { highest: { position: 10 } } }, cache: new Map(), fetch: async () => null } };
    T.user_levels.set('u-xp:gS5', { user_id: 'u-xp', guild_id: 'gS5', xp: 150, level: 1, messages: 0, last_xp_at: null, prestige: 0 });
    const member = { id: 'u-xp', roles: { cache: new Map(), add: async () => { throw new Error('Missing Permissions'); } } };
    const res = await xpShop.buyShopRole(guild, member, 'role1');
    assert(!res.ok, 'buy fails when the role cannot be granted');
    eq(T.user_levels.get('u-xp:gS5').xp, 150, 'XP refunded in full');
  });
  await test('M-08 buyShopRole race: two concurrent buys spend the same XP once', async () => {
    T.xp_shop_items.push({ guild_id: 'gS6', role_id: 'role1', xp_price: 100, name: 'VIP' });
    const role = { id: 'role1', name: 'VIP', position: 1 };
    const guild = { id: 'gS6', roles: { cache: new Map([['role1', role]]) }, members: { me: { roles: { highest: { position: 10 } } }, cache: new Map(), fetch: async () => null } };
    T.user_levels.set('u-xp:gS6', { user_id: 'u-xp', guild_id: 'gS6', xp: 150, level: 1, messages: 0, last_xp_at: null, prestige: 0 });
    const member = { id: 'u-xp', roles: { cache: new Map(), add: async () => {} } };
    const [r1, r2] = await Promise.all([
      xpShop.buyShopRole(guild, member, 'role1'),
      xpShop.buyShopRole(guild, member, 'role1'),
    ]);
    assert([r1.ok, r2.ok].filter(Boolean).length === 1, `exactly one buy succeeds, got ${JSON.stringify([r1.ok, r2.ok])}`);
    eq(T.user_levels.get('u-xp:gS6').xp, 50, '150 - 100 once = 50');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('verify harness crashed:', e); process.exit(2); });
