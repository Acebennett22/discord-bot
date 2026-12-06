// Server backup / restore (1.5.4): snapshots roles, channels, and the bot's
// own per-server settings into a JSON file under backups/
// (server-<guildId>-<timestamp>.json) — file storage, so the DB doesn't
// bloat; server_backups only holds metadata. Message history is NOT backed
// up (Discord doesn't allow reading full history for this). Restore is
// non-destructive by default: roles/channels that don't exist are created,
// ones that do exist are updated by name, and nothing is ever deleted
// unless the --replace flag is passed.
const fs = require('fs');
const path = require('path');
const db = require('./database');
const { getGuildSettings, setGuildSettings, DEFAULTS } = require('./guildSettings');

const BACKUP_DIR = path.join(__dirname, '..', '..', 'backups');

// 2.0.0 (L-09): id-first matching with an unambiguous-name fallback.
// A snapshot entry matches a live item by id when possible. The name
// fallback applies only when the name is unique in BOTH the snapshot and
// the live guild — otherwise two same-named snapshot entries would
// collapse onto one live item (or a cross-guild restore would update a
// same-named stranger instead of creating the snapshotted role/channel).
// Old snapshots without ids keep the old name behaviour for unique names.
function makeNameIdMatcher(liveItems, snapshotItems) {
  const byId = new Map(liveItems.map((x) => [x.id, x]));
  const byName = new Map(liveItems.map((x) => [x.name, x]));
  const countNames = (list) => { const m = new Map(); for (const x of list) m.set(x.name, (m.get(x.name) || 0) + 1); return m; };
  const liveCounts = countNames(liveItems);
  const snapCounts = countNames(snapshotItems);
  // Live ids the matcher has handed out (by id or by name fallback):
  // replace mode must keep them — a live role matched by the unique-name
  // fallback is the snapshot entry's counterpart even though its id is
  // not in the snapshot.
  const matchedLiveIds = new Set();
  return {
    find: (s) => {
      const hit = (s.id && byId.get(s.id)) || (snapCounts.get(s.name) === 1 && liveCounts.get(s.name) === 1 ? byName.get(s.name) : undefined);
      if (hit) matchedLiveIds.add(hit.id);
      return hit;
    },
    matchedLiveIds,
    trackCreated: (s, created) => {
      if (s.id) byId.set(s.id, created);
      byName.set(s.name, created);
      liveCounts.set(s.name, (liveCounts.get(s.name) || 0) + 1);
    },
  };
}

// 2.0.0 (H-14): backups store the full guild settings, so a restore applies
// them too — previously they were snapshotted but never read back. Only
// keys the settings layer knows (DEFAULTS) are applied, so a hand-edited or
// newer-version backup cannot inject unknown fields.
async function applyRestoredSettings(guildId, data) {
  const stored = data.settings;
  if (!stored || typeof stored !== 'object') return false;
  const patch = {};
  for (const [key, value] of Object.entries(stored)) {
    if (key in DEFAULTS) patch[key] = value;
  }
  if (!Object.keys(patch).length) return false;
  try {
    await setGuildSettings(guildId, patch);
    return true;
  } catch (err) {
    console.error(`[serverBackup] Failed to restore settings for guild ${guildId}:`, err?.message || err);
    return false;
  }
}

function backupFilePath(guildId, name) {
  const safe = String(name || 'backup').replace(/[^a-zA-Z0-9-_]/g, '-').slice(0, 64);
  return path.join(BACKUP_DIR, `server-${guildId}-${Date.now()}-${safe}.json`);
}

async function snapshotData(guildId, guildName, createdBy, name, roles, channels, settings) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const data = {
    version: 1, guildId, guildName, createdAt: new Date().toISOString(),
    createdBy: createdBy?.id || createdBy || null, name: name || 'backup',
    roles, channels, settings: settings || {},
  };
  const filePath = backupFilePath(guildId, name);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  const size = fs.statSync(filePath).size;
  let id = null;
  if (db.isEnabled()) {
    const res = await db.query(
      'INSERT INTO server_backups (guild_id, created_by, name, file_path, size_bytes) VALUES (?, ?, ?, ?, ?)',
      [guildId, createdBy?.id || createdBy || null, name || 'backup', filePath, size],
    );
    id = res.insertId;
  }
  return { id, filePath, size, roles: roles.length, channels: channels.length };
}

async function createBackup(guild, createdBy, name) {
  const roles = [...guild.roles.cache.values()]
    .filter((r) => r.id !== guild.id) // skip @everyone
    .sort((a, b) => a.position - b.position)
    .map((r) => ({ id: r.id, name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions.bitfield.toString(), position: r.position }));
  const channels = [...guild.channels.cache.values()]
    .sort((a, b) => (a.position || 0) - (b.position || 0))
    .map((c) => ({
      name: c.name, type: c.type, topic: c.topic || null, position: c.position,
      parent: c.parent?.name || null,
      permissionOverwrites: [...(c.permissionOverwrites?.cache?.values() || [])].map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() })),
    }));
  const settings = await getGuildSettings(guild.id).catch(() => ({}));
  return snapshotData(guild.id, guild.name, createdBy, name, roles, channels, settings);
}

// Restore via the Discord REST API (for the dashboard, which has no live
// discord.js client). `api` is { get, post, patch, del } bound to discordApi
// with bot headers. Roles are matched by name; permission overwrites are
// translated from stored names/IDs where possible (overwrites referencing
// roles use the restored role IDs; user overwrites are kept by ID).
async function restoreBackupViaApi(guildId, backup, { replace = false, api }) {
  const data = JSON.parse(fs.readFileSync(backup.file_path, 'utf8'));
  const summary = { rolesCreated: 0, rolesUpdated: 0, channelsCreated: 0, channelsUpdated: 0, rolesDeleted: 0, channelsDeleted: 0, settingsApplied: false };
  const rolesRes = await api.get(`/guilds/${guildId}/roles`);
  const liveRoles = rolesRes.data || [];
  const roleMatcher = makeNameIdMatcher(liveRoles, data.roles || []);
  const roleIdByName = new Map(liveRoles.map((r) => [r.name, r.id]));
  const roleIdByOldId = new Map();
  const findRole = (r) => roleMatcher.find(r);
  for (const r of data.roles || []) {
    const existing = findRole(r);
    if (existing) {
      await api.patch(`/guilds/${guildId}/roles/${existing.id}`, { color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions }).catch(() => {});
      summary.rolesUpdated += 1;
      if (r.id) roleIdByOldId.set(r.id, existing.id);
    } else {
      const created = await api.post(`/guilds/${guildId}/roles`, { name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions }).catch(() => null);
      if (created?.data?.id) { summary.rolesCreated += 1; roleIdByName.set(r.name, created.data.id); roleMatcher.trackCreated(r, created.data); if (r.id) roleIdByOldId.set(r.id, created.data.id); }
    }
  }
  const channelsRes = await api.get(`/guilds/${guildId}/channels`);
  const liveChannels = channelsRes.data || [];
  const channelMatcher = makeNameIdMatcher(liveChannels, data.channels || []);
  const channelByName = new Map(liveChannels.map((c) => [c.name, c]));
  const categoryByName = new Map(liveChannels.filter((c) => c.type === 4).map((c) => [c.name, c]));
  const findChannel = (c) => channelMatcher.find(c);
  const translateOverwrites = (list) => (list || []).map((o) => {
    let id = o.id;
    if (o.type === 0) { // role overwrite — map by stored role name if possible
      // 2.0.0 (M-12): snapshots now store the role id, so this lookup can
      // actually hit; prefer the exact old-id -> live-id map (duplicate
      // names), fall back to the name map for pre-2.0.0 snapshots.
      const match = (data.roles || []).find((r) => r.id && String(r.id) === String(o.id));
      if (match && roleIdByOldId.has(match.id)) id = roleIdByOldId.get(match.id);
      else if (match && roleIdByName.has(match.name)) id = roleIdByName.get(match.name);
    }
    return { id, type: o.type, allow: o.allow, deny: o.deny };
  });
  for (const c of data.channels || []) {
    if (c.type === 4) {
      if (!findChannel(c)) {
        const created = await api.post(`/guilds/${guildId}/channels`, { name: c.name, type: 4 }).catch(() => null);
        if (created?.data?.id) { summary.channelsCreated += 1; channelByName.set(c.name, created.data); channelMatcher.trackCreated(c, created.data); categoryByName.set(c.name, created.data); }
      }
      continue;
    }
    const parent = c.parent ? categoryByName.get(c.parent) : null;
    const existing = findChannel(c);
    if (existing) {
      await api.patch(`/channels/${existing.id}`, { topic: c.topic || undefined, parent_id: parent?.id || undefined }).catch(() => {});
      summary.channelsUpdated += 1;
    } else {
      const created = await api.post(`/guilds/${guildId}/channels`, {
        name: c.name, type: c.type, topic: c.topic || undefined,
        parent_id: parent?.id || undefined,
        permission_overwrites: translateOverwrites(c.permissionOverwrites),
      }).catch(() => null);
      if (created?.data?.id) { summary.channelsCreated += 1; channelByName.set(c.name, created.data); channelMatcher.trackCreated(c, created.data); }
    }
  }
  // 2.0.0 (H-14): restore the bot settings the backup claims to include.
  summary.settingsApplied = await applyRestoredSettings(guildId, data);
  if (replace) {
    const backupRoleIds = new Set((data.roles || []).map((r) => r.id).filter(Boolean));
    // Names of snapshot roles that carry no id (old snapshots): those are
    // matched by name, so their live counterpart is "in the backup" by
    // name. Roles from id-carrying snapshots are kept by id only — a
    // same-named extra role is surplus, not a match — except for live
    // roles the matcher claimed via the unique-name fallback (see
    // makeNameIdMatcher.matchedLiveIds).
    const backupRoleNamesNoId = new Set((data.roles || []).filter((r) => !r.id).map((r) => r.name));
    const backupChannelIds = new Set((data.channels || []).map((c) => c.id).filter(Boolean));
    const backupChannelNamesNoId = new Set((data.channels || []).filter((c) => !c.id).map((c) => c.name));
    for (const r of liveRoles) {
      if (r.managed || backupRoleIds.has(r.id) || roleMatcher.matchedLiveIds.has(r.id) || backupRoleNamesNoId.has(r.name)) continue;
      await api.del(`/guilds/${guildId}/roles/${r.id}`).catch(() => {});
      summary.rolesDeleted += 1;
    }
    for (const c of liveChannels) {
      if (backupChannelIds.has(c.id) || channelMatcher.matchedLiveIds.has(c.id) || backupChannelNamesNoId.has(c.name)) continue;
      await api.del(`/channels/${c.id}`).catch(() => {});
      summary.channelsDeleted += 1;
    }
  }
  return summary;
}

async function listBackups(guildId) {
  if (!db.isEnabled()) return [];
  return await db.query('SELECT * FROM server_backups WHERE guild_id = ? ORDER BY created_at DESC LIMIT 20', [guildId]) || [];
}

// Restore: creates missing roles/channels, updates existing ones by name.
// Returns a summary. Never deletes anything unless replace=true.
async function restoreBackup(guild, backup, { replace = false } = {}) {
  const data = JSON.parse(fs.readFileSync(backup.file_path, 'utf8'));
  const summary = { rolesCreated: 0, rolesUpdated: 0, channelsCreated: 0, channelsUpdated: 0, rolesDeleted: 0, channelsDeleted: 0, settingsApplied: false };
  // 2.0.0 (L-09): id-first matching with an unambiguous-name fallback
  // (see makeNameIdMatcher) — duplicate names no longer collide.
  const liveRoles = [...guild.roles.cache.values()];
  const roleMatcher = makeNameIdMatcher(liveRoles, data.roles || []);
  const createdRoles = new Map();
  const findRole = (r) => roleMatcher.find(r);
  for (const r of data.roles || []) {
    const existing = findRole(r);
    if (existing) {
      await existing.edit({ color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions) }).catch(() => {});
      summary.rolesUpdated += 1;
      createdRoles.set(r.name, existing);
    } else {
      const created = await guild.roles.create({ name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions) }).catch(() => null);
      if (created) { summary.rolesCreated += 1; createdRoles.set(r.name, created); roleMatcher.trackCreated(r, created); }
    }
  }
  const liveChannels = [...guild.channels.cache.values()];
  const channelMatcher = makeNameIdMatcher(liveChannels, data.channels || []);
  const channelByName = new Map(liveChannels.map((c) => [c.name, c]));
  const categoryByName = new Map(liveChannels.filter((c) => c.type === 4).map((c) => [c.name, c]));
  const findChannel = (c) => channelMatcher.find(c);
  for (const c of data.channels || []) {
    if (c.type === 4) { // categories first pass handled inline below
      if (!findChannel(c)) {
        const created = await guild.channels.create({ name: c.name, type: 4 }).catch(() => null);
        if (created) { summary.channelsCreated += 1; channelByName.set(c.name, created); channelMatcher.trackCreated(c, created); categoryByName.set(c.name, created); }
      }
      continue;
    }
    const parent = c.parent ? categoryByName.get(c.parent) : null;
    const existing = findChannel(c);
    if (existing) {
      await existing.edit({ topic: c.topic || undefined, parent: parent || undefined }).catch(() => {});
      summary.channelsUpdated += 1;
    } else {
      const created = await guild.channels.create({ name: c.name, type: c.type, topic: c.topic || undefined, parent: parent || undefined }).catch(() => null);
      if (created) { summary.channelsCreated += 1; channelByName.set(c.name, created); channelMatcher.trackCreated(c, created); }
    }
  }
  // 2.0.0 (H-14): restore the bot settings the backup claims to include.
  summary.settingsApplied = await applyRestoredSettings(guild.id, data);
  if (replace) {
    // Delete roles/channels that exist now but weren't in the backup.
    // Same keep rule as restoreBackupViaApi: by id for id-carrying
    // snapshots, by name only for snapshot entries without an id.
    const backupRoleIds = new Set((data.roles || []).map((r) => r.id).filter(Boolean));
    const backupRoleNamesNoId = new Set((data.roles || []).filter((r) => !r.id).map((r) => r.name));
    const backupChannelIds = new Set((data.channels || []).map((c) => c.id).filter(Boolean));
    const backupChannelNamesNoId = new Set((data.channels || []).filter((c) => !c.id).map((c) => c.name));
    for (const r of [...guild.roles.cache.values()]) {
      if (r.id === guild.id || r.managed || r.position >= guild.members.me.roles.highest.position) continue;
      if (backupRoleIds.has(r.id) || roleMatcher.matchedLiveIds.has(r.id) || backupRoleNamesNoId.has(r.name)) continue;
      await r.delete('Server backup restore (--replace)').catch(() => {});
      summary.rolesDeleted += 1;
    }
    for (const c of [...guild.channels.cache.values()]) {
      if (backupChannelIds.has(c.id) || channelMatcher.matchedLiveIds.has(c.id) || backupChannelNamesNoId.has(c.name)) continue;
      await c.delete('Server backup restore (--replace)').catch(() => {});
      summary.channelsDeleted += 1;
    }
  }
  return summary;
}

module.exports = { createBackup, snapshotData, listBackups, restoreBackup, restoreBackupViaApi, BACKUP_DIR };
