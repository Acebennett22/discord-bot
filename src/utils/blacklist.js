// Server + user blacklists (2.2.29). Global, owner-managed:
// - guild_blacklist: the bot auto-leaves these servers (on join, on the
//   startup/periodic sweep) and refuses commands there.
// - user_blacklist: these users get no command responses anywhere.
// The bot owner can never be user-blacklisted and is exempt from both
// checks in the dispatcher (owner override) — the sweep still leaves a
// blacklisted guild even if the owner is in it, that is the point.
// Tables self-heal in database.js runMigrations (same shape as
// sql/schema.sql). No DB = empty blacklists, commands keep working.
// Bot and dashboard are separate processes sharing MySQL, so reads go
// through a short in-memory cache (10s) — a dashboard edit takes effect
// in the bot within seconds, and the 60s sweep covers guild leaves.
const db = require('./database');
const config = require('./config');

const CACHE_MS = 10_000;
let cache = { at: 0, guilds: new Map(), users: new Map() };

async function load(force = false) {
  if (!force && Date.now() - cache.at < CACHE_MS) return cache;
  if (!db.isEnabled()) {
    cache = { at: Date.now(), guilds: new Map(), users: new Map() };
    return cache;
  }
  const [guildRows, userRows] = await Promise.all([
    db.query('SELECT guild_id, reason, added_by, created_at FROM guild_blacklist ORDER BY created_at DESC'),
    db.query('SELECT user_id, reason, added_by, created_at FROM user_blacklist ORDER BY created_at DESC'),
  ]);
  // A failed query returns null — keep the last good cache instead of
  // briefly un-blacklisting everything on a DB hiccup.
  if (guildRows === null || userRows === null) return cache;
  cache = {
    at: Date.now(),
    guilds: new Map(guildRows.map((r) => [String(r.guild_id), r])),
    users: new Map(userRows.map((r) => [String(r.user_id), r])),
  };
  return cache;
}

async function isGuildBlacklisted(guildId) {
  if (!guildId) return false;
  const { guilds } = await load();
  return guilds.has(String(guildId));
}

async function isUserBlacklisted(userId) {
  if (!userId || userId === config.ownerId) return false;
  const { users } = await load();
  return users.has(String(userId));
}

// Combined check for button/modal/message handlers (3.2.1): the
// dispatcher only covers chat-input + autocomplete, so every other
// interaction handler calls this first. Owner exempt.
async function isBlacklisted(userId, guildId) {
  if (userId && String(userId) === String(config.ownerId)) return false;
  return (await isUserBlacklisted(userId)) || (await isGuildBlacklisted(guildId));
}

async function listBlacklists() {
  const { guilds, users } = await load(true);
  return { guilds: [...guilds.values()], users: [...users.values()] };
}

function validId(id) {
  return /^\d{17,20}$/.test(String(id || ''));
}

// Returns { ok } or { ok: false, error } — callers (owner commands,
// dashboard API) surface the error verbatim.
async function addBlacklist(type, id, reason, addedBy) {
  if (!['server', 'user'].includes(type)) return { ok: false, error: 'Type must be server or user.' };
  if (!validId(id)) return { ok: false, error: 'Enter a valid Discord ID (17–20 digits).' };
  if (type === 'user' && String(id) === String(config.ownerId)) {
    return { ok: false, error: 'The bot owner cannot be blacklisted.' };
  }
  if (!db.isEnabled()) return { ok: false, error: 'Database unavailable — blacklists need MySQL.' };
  const table = type === 'server' ? 'guild_blacklist' : 'user_blacklist';
  const column = type === 'server' ? 'guild_id' : 'user_id';
  const result = await db.query(
    `INSERT INTO ${table} (${column}, reason, added_by) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE reason = VALUES(reason), added_by = VALUES(added_by)`,
    [String(id), reason ? String(reason).slice(0, 500) : null, addedBy ? String(addedBy) : null],
  );
  if (!result) return { ok: false, error: 'Database write failed.' };
  await load(true);
  return { ok: true };
}

async function removeBlacklist(type, id) {
  if (!['server', 'user'].includes(type)) return { ok: false, error: 'Type must be server or user.' };
  if (!validId(id)) return { ok: false, error: 'Enter a valid Discord ID (17–20 digits).' };
  if (!db.isEnabled()) return { ok: false, error: 'Database unavailable — blacklists need MySQL.' };
  const table = type === 'server' ? 'guild_blacklist' : 'user_blacklist';
  const column = type === 'server' ? 'guild_id' : 'user_id';
  const result = await db.query(`DELETE FROM ${table} WHERE ${column} = ?`, [String(id)]);
  if (!result) return { ok: false, error: 'Database write failed.' };
  await load(true);
  return { ok: true, removed: result.affectedRows > 0 };
}

// Leave every blacklisted guild this shard can see. Runs on startup and
// every 60s (ready.js), so a dashboard/owner-command blacklist takes
// effect without a restart. Returns the guilds left, for logging.
async function sweepBlacklistedGuilds(client) {
  const { guilds } = await load(true);
  const left = [];
  for (const guild of client.guilds.cache.values()) {
    if (!guilds.has(guild.id)) continue;
    const name = guild.name;
    const id = guild.id;
    await guild.leave().catch(() => {});
    if (!client.guilds.cache.has(id)) left.push({ id, name });
  }
  return left;
}

module.exports = {
  isGuildBlacklisted,
  isUserBlacklisted,
  isBlacklisted,
  listBlacklists,
  addBlacklist,
  removeBlacklist,
  sweepBlacklistedGuilds,
  validId,
};
