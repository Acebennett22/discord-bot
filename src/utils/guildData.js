// Guild data retention + purge (public hosting).
//
// When the bot is removed from a guild, guildDelete records the
// departure in departed_guilds; after config.publicHosting
// .dataRetentionDays (default 30) the guild's data is purged.
// Re-adding the bot (guildCreate) cancels the pending purge, so a
// kick/re-add keeps the setup. The owner can purge immediately with
// /owner purge-guild (also the privacy-request path).
//
// Purge coverage (audited 3.2.0 against sql/schema.sql + premium.sql):
// - every table with a guild_id column, discovered live from
//   INFORMATION_SCHEMA so future tables are covered automatically,
//   EXCEPT the keep-list below;
// - child tables with no guild_id, deleted via their parent first;
// - on-disk files: ticket transcripts, server backups, guild avatar;
// - src/data/warns.json keys for the guild (primary warn store).
// Keep-list: guild_blacklist (enforcement must survive or they rejoin),
// feature_suggestions (global; origin metadata nulled instead),
// departed_guilds itself. Global rows in guild_id tables use ''/NULL
// (command/feature toggles, shared game servers, broadcasts) and are
// untouched by a WHERE guild_id = ? delete.
// Residuals (disclosed in the privacy policy): full-DB backup dumps
// age out on their 30-day rotation; logs/bot-errors.log lines are not
// per-guild purged.
const fs = require('fs');
const path = require('path');
const db = require('./database');
const config = require('./config');

const ROOT = path.join(__dirname, '..', '..');
const KEEP_TABLES = new Set(['guild_blacklist', 'feature_suggestions', 'departed_guilds']);

// [childTable, fkColumn, parentTable] — delete before the parent rows go.
const CHILD_DELETES = [
  ['event_rsvps', 'event_id', 'scheduled_events'],
  ['game_server_status', 'server_id', 'game_servers'],
  ['giveaway_entries', 'giveaway_id', 'giveaways'],
  ['giveaway_winners', 'giveaway_id', 'giveaways'],
  ['giveaway_bonus', 'giveaway_id', 'giveaways'],
  ['modmail_messages', 'thread_id', 'modmail_threads'],
  ['role_menu_items', 'menu_id', 'role_menus'],
  ['suggestion_votes', 'suggestion_id', 'suggestions'],
];

function retentionDays() {
  const n = Number(config.publicHosting?.dataRetentionDays);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 30;
}

const DEPARTED_CREATE = `CREATE TABLE IF NOT EXISTS departed_guilds (
  guild_id VARCHAR(32) NOT NULL,
  guild_name VARCHAR(128) NULL,
  left_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  purge_after TIMESTAMP NOT NULL,
  PRIMARY KEY (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

async function ensureTable() {
  if (!db.isEnabled()) return false;
  const r = await db.query(DEPARTED_CREATE);
  return r !== null;
}

async function recordGuildDeparture(guildId, guildName) {
  if (!guildId || !db.isEnabled()) return;
  await ensureTable();
  const days = retentionDays();
  await db.query(
    `INSERT INTO departed_guilds (guild_id, guild_name, left_at, purge_after)
     VALUES (?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))
     ON DUPLICATE KEY UPDATE guild_name = VALUES(guild_name), left_at = NOW(), purge_after = VALUES(purge_after)`,
    [String(guildId), guildName ? String(guildName).slice(0, 128) : null, days],
  );
  if (days === 0) await purgeGuildData(guildId).catch(() => {});
}

async function cancelGuildDeparture(guildId) {
  if (!guildId || !db.isEnabled()) return;
  await ensureTable();
  await db.query('DELETE FROM departed_guilds WHERE guild_id = ?', [String(guildId)]);
}

async function guildTables() {
  const rows = await db.query(
    `SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'guild_id'`,
  );
  if (!rows) return [];
  return rows.map((r) => r.name).filter((t) => /^[a-z0-9_]+$/i.test(t) && !KEEP_TABLES.has(t));
}

function unlinkQuiet(file) {
  try { fs.unlinkSync(file); return true; } catch { return false; }
}

function purgeFiles(guildId, transcriptPaths, backupPaths) {
  let removed = 0;
  const safe = (p) => {
    const resolved = path.resolve(ROOT, p);
    return resolved.startsWith(ROOT + path.sep) ? resolved : null;
  };
  for (const p of [...transcriptPaths, ...backupPaths]) {
    const resolved = p && safe(p);
    if (resolved && unlinkQuiet(resolved)) removed++;
  }
  // Orphan transcripts (file present, index row gone) + guild avatar.
  for (const [dir, prefix] of [
    [path.join(ROOT, 'transcripts'), `${guildId}-`],
    [path.join(ROOT, 'backups'), `server-${guildId}-`],
    [path.join(ROOT, 'src', 'data', 'guild-avatars'), `${guildId}.`],
  ]) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { /* dir may not exist */ }
    for (const name of names) {
      if (name.startsWith(prefix) && unlinkQuiet(path.join(dir, name))) removed++;
    }
  }
  // warns.json is the primary warn store, keyed "<guildId>:<userId>".
  const warnsPath = path.join(ROOT, 'src', 'data', 'warns.json');
  try {
    const data = JSON.parse(fs.readFileSync(warnsPath, 'utf8'));
    let changed = false;
    for (const key of Object.keys(data)) {
      if (key.startsWith(`${guildId}:`)) { delete data[key]; changed = true; }
    }
    if (changed) fs.writeFileSync(warnsPath, JSON.stringify(data, null, 2));
  } catch { /* absent/corrupt warns file — DB mirror still purged */ }
  return removed;
}

// Purge one guild's data now. Returns { tables, rows, files } counts.
// Best-effort per table: a missing table (premium not installed) is
// skipped, never fatal. Idempotent.
async function purgeGuildData(guildId) {
  const id = String(guildId);
  const result = { tables: 0, rows: 0, files: 0 };
  if (!db.isEnabled()) return result;
  await ensureTable();

  const transcripts = await db.query('SELECT file_path FROM ticket_transcripts WHERE guild_id = ?', [id]).catch(() => null) || [];
  const ticketPaths = await db.query('SELECT transcript_path FROM tickets WHERE guild_id = ? AND transcript_path IS NOT NULL', [id]).catch(() => null) || [];
  const backups = await db.query('SELECT file_path FROM server_backups WHERE guild_id = ?', [id]).catch(() => null) || [];

  for (const [child, fk, parent] of CHILD_DELETES) {
    const r = await db.query(
      `DELETE FROM \`${child}\` WHERE \`${fk}\` IN (SELECT id FROM \`${parent}\` WHERE guild_id = ?)`,
      [id],
    ).catch(() => null);
    if (r) { result.tables++; result.rows += r.affectedRows || 0; }
  }
  for (const table of await guildTables()) {
    const r = await db.query(`DELETE FROM \`${table}\` WHERE guild_id = ?`, [id]).catch(() => null);
    if (r) { result.tables++; result.rows += r.affectedRows || 0; }
  }
  // Feature suggestions are global; scrub this guild's origin metadata.
  await db.query(
    'UPDATE feature_suggestions SET guild_id = NULL, guild_name = NULL, channel_id = NULL, message_id = NULL WHERE guild_id = ?',
    [id],
  ).catch(() => null);
  await db.query('DELETE FROM departed_guilds WHERE guild_id = ?', [id]).catch(() => null);

  result.files = purgeFiles(
    id,
    [...transcripts.map((r) => r.file_path), ...ticketPaths.map((r) => r.transcript_path)],
    backups.map((r) => r.file_path),
  );
  console.log(`[guildData] Purged guild ${id}: ${result.rows} rows across ${result.tables} tables, ${result.files} files.`);
  return result;
}

// Purge every departed guild past its retention date. isMember(guildId)
// guards the missed-guildCreate case (bot re-added while offline): if
// the bot is actually in the guild, cancel instead of purging.
async function purgeDueGuilds(isMember) {
  if (!db.isEnabled()) return [];
  await ensureTable();
  const due = await db.query('SELECT guild_id FROM departed_guilds WHERE purge_after <= NOW()') || [];
  const purged = [];
  for (const row of due) {
    const id = String(row.guild_id);
    if (isMember && await isMember(id).catch(() => false)) {
      await cancelGuildDeparture(id);
      continue;
    }
    await purgeGuildData(id);
    purged.push(id);
  }
  // Message-log retention: deleted/edited content older than 90 days.
  await db.query('DELETE FROM message_logs WHERE created_at < DATE_SUB(NOW(), INTERVAL 90 DAY)').catch(() => null);
  return purged;
}

// Daily sweep; call once from ready (shard 0 / unsharded only — the
// caller guards, deletes are idempotent anyway).
function startGuildDataSweep(client) {
  const isMember = async (guildId) => {
    if (client.guilds.cache.has(guildId)) return true;
    if (!client.shard) return false;
    const found = await client.shard.broadcastEval(
      (c, { id }) => c.guilds.cache.has(id), { context: { id: guildId } },
    ).catch(() => []);
    return found.some(Boolean);
  };
  const run = () => purgeDueGuilds(isMember).catch((err) => console.error('[guildData] Sweep failed:', err?.message || err));
  run();
  const timer = setInterval(run, 24 * 60 * 60 * 1000);
  timer.unref?.();
  return timer;
}

module.exports = {
  retentionDays, recordGuildDeparture, cancelGuildDeparture,
  purgeGuildData, purgeDueGuilds, startGuildDataSweep,
  KEEP_TABLES, CHILD_DELETES, DEPARTED_CREATE,
};
