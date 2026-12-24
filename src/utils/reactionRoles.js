// Reaction roles — button-based (preferred). Classic reactions are NOT used:
// buttons are reliable, don't need the GuildMessageReactions intent, and
// can't be spoofed by reacting to the wrong message.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./database');
const { buildReactionRoleEmbed, stripPanelList, PANEL_COLOR } = require('./rolePanelEmbed');

function emojiLabel(emoji) {
  // Custom emoji <:name:id> -> show name; unicode -> itself.
  const m = /^<a?:(\w+):\d+>$/.exec(emoji);
  return m ? m[1] : emoji;
}

function emojiButton(emoji, roleId, roleName) {
  // 1.15.36: the label is the ROLE NAME (truncated to Discord's 80-char
  // button-label limit), with the emoji rendered beside it via setEmoji —
  // so a button reads "💻 PC Warrior". Falls back to the role ID when the
  // name could not be resolved, so a refresh never fails over a name.
  const label = String(roleName || roleId).slice(0, 80);
  const btn = new ButtonBuilder().setCustomId(`rr:${roleId}`).setLabel(label).setStyle(ButtonStyle.Secondary);
  // Custom emoji need the raw <...:...> form; unicode emoji go in directly.
  if (/^<a?:\w+:\d+>$/.test(emoji)) {
    const [,, id] = emoji.replace(/[<>]/g, '').split(':');
    btn.setEmoji(id);
  } else {
    btn.setEmoji(emoji);
  }
  return btn;
}

// Exclusive mappings (2.2.27): picking one removes the member's other
// exclusive roles mapped on the SAME message (a color picker — one color
// at a time). Pure selection helper so the rule is unit-testable without
// Discord/DB: given the message's mappings, the clicked role id, and the
// member's current role ids, return the role ids to remove before
// granting. Non-exclusive clicked mapping -> [] (old toggle behavior).
// Only other EXCLUSIVE mappings are removed; a non-exclusive role on the
// same message is never stripped by an exclusive pick.
function exclusiveRemovals(mappings, clickedRoleId, memberRoleIds) {
  const clicked = (mappings || []).find((m) => String(m.role_id) === String(clickedRoleId));
  if (!clicked || !clicked.exclusive) return [];
  const have = new Set([...(memberRoleIds || [])].map(String));
  return [...new Set((mappings || [])
    .filter((m) => m.exclusive && String(m.role_id) !== String(clickedRoleId) && have.has(String(m.role_id)))
    .map((m) => String(m.role_id)))];
}

async function getMappings(messageId) {
  if (!db.isEnabled()) return [];
  return (await db.query('SELECT * FROM reaction_roles WHERE message_id = ?', [messageId])) || [];
}

// The one read the dashboard list (settings GET) and /reactionroles-list
// use — the duplicate check reads THESE rows (1.15.38), so it can never
// disagree with the list. A separately-scoped duplicate SELECT drifted
// twice (1.15.37's channel scoping still left the live check contradicting
// the list), and two full-stack reproductions proved the repo's add path
// is correct for the live inputs — the live false duplicate came from
// outside the repo code (a stale dashboard process: /version reads
// package.json on first request, so it cannot prove process age). A single
// shared read cannot disagree with the list by construction, and every
// rejection now names the matched row, so a recurrence is diagnosable
// from the dashboard console alone.
async function listGuildMappings(guildId) {
  if (!db.isEnabled()) return [];
  return (await db.query('SELECT id, message_id, channel_id, emoji, role_id, required_role_id, min_days_in_server, min_level, exclusive FROM reaction_roles WHERE guild_id = ? ORDER BY message_id', [guildId])) || [];
}

// Every duplicate rejection is logged with the exact params (emoji code
// points included) and the matched row, so a false duplicate can be
// diagnosed from the dashboard console alone instead of guessed at.
function logDuplicateCheck({ guildId, channelId, messageId, emoji }, matched) {
  const points = [...String(emoji || '')].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase()}`).join(' ');
  console.error(`[reaction-roles] duplicate rejected: guild=${guildId} channel=${channelId} message=${messageId} emoji=${emoji} (${points}) matched mapping #${matched?.id} channel=${matched?.channel_id} message=${matched?.message_id} role=${matched?.role_id}`);
}

// True when the reaction-role message is enabled (1.14.1). A message with
// no mappings at all counts as disabled — there is nothing to grant.
async function isMessageEnabled(messageId) {
  const mappings = await getMappings(messageId);
  if (!mappings.length) return false;
  return mappings.every((m) => m.enabled !== 0);
}

// Role-name resolvers (1.15.36): buildRows() labels buttons with role
// names, but only sees role IDs. Both factories return an async
// (roleId) => name | null; a null means "unresolvable" and the caller
// falls back to the role ID as the label — never throws.
function roleNameResolverFromGuild(guild) {
  let allPromise = null;
  return async (roleId) => {
    const cached = guild?.roles?.cache?.get(roleId);
    if (cached) return cached.name;
    if (!allPromise) allPromise = guild?.roles?.fetch().catch(() => null);
    const all = await allPromise;
    return all?.get(roleId)?.name || null;
  };
}
function roleNameResolverFromRest(discord, guildId) {
  let rolesPromise = null;
  return async (roleId) => {
    if (!rolesPromise) rolesPromise = discord.listGuildRoles(guildId).catch(() => []);
    const roles = (await rolesPromise) || [];
    return roles.find((r) => String(r.id) === String(roleId))?.name || null;
  };
}

async function buildRows(messageId, roleNameResolver) {
  const mappings = await getMappings(messageId);
  const enabled = mappings.length > 0 && mappings.every((m) => m.enabled !== 0);
  // Resolve each distinct role's name once, so every button can show it.
  // No resolver (or an unresolvable role) falls back to the role ID label.
  const names = new Map();
  if (roleNameResolver) {
    await Promise.all([...new Set(mappings.map((m) => m.role_id))].map(async (id) => {
      try { names.set(id, await roleNameResolver(id)); } catch { names.set(id, null); }
    }));
  }
  const rows = [];
  for (let i = 0; i < mappings.length; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(
      ...mappings.slice(i, i + 5).map((m) => {
        const btn = emojiButton(m.emoji, m.role_id, names.get(m.role_id) || null);
        if (!enabled) btn.setDisabled(true);
        return btn;
      }),
    ));
  }
  return rows;
}

// Dashboard add-mapping (1.15.32) — the dashboard has no bot client, so the
// route passes in a small `discord` adapter around its REST client.
// `botUserId` is the bot's own user id (config.clientId): reaction-role
// buttons can only be added to the bot's own messages, so a mapping on
// anyone else's message would be dead on arrival.
// Resolve the form's two emoji inputs into the one stored value. Custom
// wins when both are filled. Throws a user-facing Error when neither is
// usable.
function resolveEmojiInput(emojiCustom, emojiUnicode) {
  const custom = String(emojiCustom || '').trim();
  if (custom) {
    if (!/^<a?:\w+:\d+>$/.test(custom)) throw new Error('That custom emoji value looks invalid — pick one from the list.');
    return custom;
  }
  const unicode = String(emojiUnicode || '').trim();
  if (!unicode) throw new Error('Pick a custom emoji from the list or type a Unicode emoji.');
  if (/\s/.test(unicode)) throw new Error('Type a single Unicode emoji (no spaces).');
  const points = [...unicode];
  if (points.length > 4 || !points.some((ch) => ch.codePointAt(0) > 127)) {
    throw new Error('Type a single Unicode emoji.');
  }
  return unicode;
}

// A custom emoji must belong to this guild — the form only offers the
// guild's own, but the value comes from the client, so verify. Unicode
// passes through (Discord itself is the backstop at PATCH time).
function validateEmojiAgainstGuild(emoji, guildEmojis) {
  const m = /^<a?:\w+:(\d+)>$/.exec(emoji);
  if (!m) return;
  if (!(guildEmojis || []).some((e) => String(e.id) === m[1])) {
    fail(400, 'That custom emoji is not in this server.');
  }
}

function fail(status, message) { const e = new Error(message); e.status = status; throw e; }

// Shared per-batch context (1.15.33): caches the guild emoji list and the
// message fetches, so a batch touching one message N times hits Discord
// once per message instead of once per row.
function batchContext(discord, guildId) {
  let emojisPromise = null;
  const messages = new Map();
  return {
    listGuildEmojis: () => (emojisPromise ||= discord.listGuildEmojis(guildId).catch(() => [])),
    getMessage: (channelId, messageId) => {
      const key = `${channelId}:${messageId}`;
      if (!messages.has(key)) messages.set(key, discord.getMessage(channelId, messageId).catch(() => null));
      return messages.get(key);
    },
  };
}

// Read-only checks shared by the single add, the bulk add, and the edit.
// Throws a user-facing Error (with .status: 400 validation) when anything
// is wrong. `excludeId` (2.2.1) is the mapping being edited — it never
// counts against itself in the duplicate check.
async function validateMappingForInsert({ guildId, channelId, messageId, emoji, botUserId, excludeId }, ctx) {
  const guildEmojis = await ctx.listGuildEmojis();
  validateEmojiAgainstGuild(emoji, guildEmojis);
  const message = await ctx.getMessage(channelId, messageId);
  if (!message) fail(400, 'That message does not exist in this channel.');
  if (message.author?.id !== botUserId) fail(400, "That message wasn't posted by the bot — reaction roles can only be added to the bot's own messages.");
  // Duplicate check (1.15.38): read the same guild-wide rows the list
  // shows and match in JS — same (channel, message, emoji) as before, but
  // the read is the list's read, so the check and the list cannot
  // disagree. A row under the same message with a wrong channel is NOT a
  // duplicate at this stage — the insert path repairs its channel instead
  // (see insertMappingRow); only an exact (channel, message, emoji)
  // match is rejected, and the error names the matched mapping.
  const stored = await listGuildMappings(guildId);
  const dup = stored.find((m) => m.channel_id === channelId && m.message_id === messageId && m.emoji === emoji && (excludeId == null || String(m.id) !== String(excludeId)));
  if (dup) {
    logDuplicateCheck({ guildId, channelId, messageId, emoji }, dup);
    fail(400, `That emoji is already mapped on this message (mapping #${dup.id}, role ${dup.role_id}).`);
  }
}

// A database error, reduced to a diagnosable (non-secret) reason for the
// API response: the MySQL code/number and the server's own message. The
// params here are guild/channel/message/emoji/role IDs only — no secrets.
function dbReason(error) {
  if (!error) return 'please try adding it again';
  const detail = error.sqlMessage || error.message || 'unknown error';
  return `MySQL ${error.errno || '?'} (${error.code || 'unknown error'}): ${detail}`;
}

// 1.15.39: the real INSERT error, logged where a human can read it — the
// dashboard console, with the SQL and the parameters. (The error-log
// pipeline write happens in the dashboard route, which already owns
// errorLogger; this module stays a pure DB helper.) Before this, the
// error was swallowed by db.query() and nothing recorded it anywhere —
// the Staff Errors page had no row at all for the live save failures.
function logInsertError({ guildId, channelId, messageId, emoji, roleId }, error) {
  const points = [...String(emoji || '')].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase()}`).join(' ');
  console.error(`[reaction-roles] INSERT failed: guild=${guildId} channel=${channelId} message=${messageId} emoji=${emoji} (${points}) role=${roleId} — INSERT INTO reaction_roles (guild_id, channel_id, message_id, emoji, role_id) VALUES (?, ?, ?, ?, ?) [${guildId}, ${channelId}, ${messageId}, ${emoji}, ${roleId}] — ${dbReason(error)}`);
}

async function insertMappingRow({ guildId, channelId, messageId, emoji, roleId, exclusive }) {
  // Verify the row actually persisted (1.15.37). The INSERT error is now
  // surfaced through db.queryDetailed (1.15.39) instead of swallowed by
  // db.query(): the old code could never see an INSERT failure, so its
  // ER_DUP_ENTRY catch was dead code and a failed save could only report
  // the generic "could not be saved" 500 with the real cause lost. The
  // live cause, verified on MariaDB 10.11 against the exact schema:
  // reaction_roles.emoji was utf8mb4_unicode_ci (UCA 4.0), under which
  // every post-Unicode-4.0 emoji has the SAME collation weight, so the
  // UNIQUE KEY rejected a second emoji for the same message with
  // ER_DUP_ENTRY 1062 — only 💻 and ▶️ ever landed. The column is
  // migrated to utf8mb4_bin on startup (see database.js); if a save still
  // fails, the real MySQL error is logged and reported here.
  const { rows: result, error } = await db.queryDetailed(
    'INSERT INTO reaction_roles (guild_id, channel_id, message_id, emoji, role_id, exclusive) VALUES (?, ?, ?, ?, ?, ?)',
    [guildId, channelId, messageId, emoji, roleId, exclusive ? 1 : 0],
  );
  if (!error && result?.affectedRows === 1) return;
  if (error) logInsertError({ guildId, channelId, messageId, emoji, roleId }, error);
  // The insert did not land. Look up what is actually stored for this
  // (guild, message, emoji) — the same guild-wide read the list shows
  // (1.15.38), so the lookup and the list cannot disagree. Deliberately
  // WITHOUT the channel filter, so a row stored under the same message
  // but a wrong channel is found instead of reported as a mystery failure.
  const stored = await listGuildMappings(guildId).catch(() => null);
  const ex = stored?.find((m) => m.message_id === messageId && m.emoji === emoji);
  if (!ex) {
    fail(500, `The mapping for ${emoji} could not be saved to the database — ${dbReason(error)}.`);
  }
  if (ex.role_id !== roleId) {
    logDuplicateCheck({ guildId, channelId, messageId, emoji }, ex);
    fail(400, `That emoji is already mapped on this message (mapping #${ex.id}, role ${ex.role_id}).`);
  }
  if (ex.channel_id !== channelId) {
    // Same message, emoji and role, but the stored channel is wrong (the
    // add form carries a channel per row, and the duplicate check is
    // scoped by channel) — repair the stored channel instead of blocking
    // the re-add with a duplicate error. A message lives in exactly one
    // channel, so this re-key is always correct.
    const repaired = await db.query(
      'UPDATE reaction_roles SET channel_id = ? WHERE guild_id = ? AND message_id = ? AND emoji = ?',
      [channelId, guildId, messageId, emoji],
    ).catch(() => null);
    if (repaired?.affectedRows === 1) return;
  }
  logDuplicateCheck({ guildId, channelId, messageId, emoji }, ex);
  fail(400, `That emoji is already mapped on this message (mapping #${ex.id}, role ${ex.role_id}).`);
}

async function deleteMappingRow({ guildId, messageId, emoji }) {
  await db.query('DELETE FROM reaction_roles WHERE guild_id = ? AND message_id = ? AND emoji = ?', [guildId, messageId, emoji]).catch(() => {});
}

// Refresh one message's buttons through the same buildRows() the bot uses.
// `guildId` lets the dashboard's REST adapter resolve role names for the
// labels (1.15.36); without it (or without listGuildRoles on the adapter)
// buttons fall back to role-ID labels instead of failing.
// Rebuild a panel's embed from its stored mappings (3.2.5), keeping
// the admin's title/intro (and a custom color if they set one via the
// dashboard) while the role list, brand styling, logo thumbnail, and
// footer are regenerated. `existing` is the live embed (REST JSON or
// a discord.js Embed — both expose title/description/color).
function panelEmbedFromExisting(existing, mappings, roleNames, opts = {}) {
  const color = typeof existing?.color === 'number' && existing.color !== PANEL_COLOR
    ? existing.color : undefined;
  return buildReactionRoleEmbed({
    title: existing?.title || 'Roles',
    intro: stripPanelList(existing?.description) || undefined,
    mappings,
    roleNames,
  }, { ...opts, color });
}

async function refreshMessageButtons(channelId, messageId, discord, guildId) {
  const resolver = (guildId && discord?.listGuildRoles)
    ? roleNameResolverFromRest(discord, guildId)
    : null;
  const components = (await buildRows(messageId, resolver)).map((row) => row.toJSON());
  // Also rebuild the embed so its role list matches the buttons
  // (3.2.5). If the live message can't be read, buttons alone still
  // refresh — the old behavior — rather than failing the save.
  const message = discord?.getMessage
    ? await discord.getMessage(channelId, messageId).catch(() => null)
    : null;
  if (!message) {
    await discord.patchMessage(channelId, messageId, { components });
    return;
  }
  const mappings = await getMappings(messageId);
  const embed = panelEmbedFromExisting((message.embeds || [])[0], mappings, null);
  await discord.patchMessage(channelId, messageId, { embeds: [embed.toJSON()], components });
}

// Insert one mapping in the exact shape /reactionroles-add writes, then
// refresh the message's buttons through the same buildRows() the bot uses
// — so a dashboard-added mapping works and looks identical to a
// command-added one, with no bot restart (handlers read the DB per event).
// Throws a user-facing Error (with .status: 400 validation, 502 Discord).
async function addMapping({ guildId, channelId, messageId, emoji, roleId, exclusive, botUserId }, discord) {
  const ctx = batchContext(discord, guildId);
  await validateMappingForInsert({ guildId, channelId, messageId, emoji, botUserId }, ctx);
  await insertMappingRow({ guildId, channelId, messageId, emoji, roleId, exclusive });
  try {
    await refreshMessageButtons(channelId, messageId, discord, guildId);
  } catch (err) {
    // The buttons are the whole interface — a mapping without them is
    // useless, so roll the row back instead of leaving an orphan.
    await deleteMappingRow({ guildId, messageId, emoji });
    const detail = err.response?.data?.message || err.message || 'unknown error';
    fail(502, `Discord refused the button update (${detail}) — the mapping was not kept.`);
  }
  return { messageId, channelId };
}

// Bulk add (1.15.33). `rows` are already normalized ({channelId, messageId,
// emoji, roleId}) with the route-level checks (channel/role exist, emoji
// resolved) done. Every row is validated first, then the valid ones are
// inserted; each affected message's buttons are refreshed exactly once.
// Returns per-row results aligned with `rows`: { ok: true } or
// { ok: false, error }. A bad row never blocks the others, and a refused
// button refresh rolls back only this batch's rows on that message.
async function addMappingsBatch({ guildId, botUserId, rows }, discord) {
  const ctx = batchContext(discord, guildId);
  const results = rows.map(() => null);
  const seen = new Set();
  const valid = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const key = `${row.messageId}:${row.emoji}`;
    if (seen.has(key)) {
      results[i] = { ok: false, error: 'The same emoji is used twice for this message in this batch.' };
      continue;
    }
    seen.add(key);
    try {
      await validateMappingForInsert({ guildId, ...row, botUserId }, ctx);
      valid.push({ ...row, index: i });
    } catch (e) {
      results[i] = { ok: false, error: e.message };
    }
  }
  // Insert the valid rows. A race duplicate surfaces as ER_DUP_ENTRY here.
  const inserted = [];
  for (const row of valid) {
    try {
      await insertMappingRow({ guildId, ...row });
      inserted.push(row);
    } catch (e) {
      results[row.index] = { ok: false, error: e.message };
    }
  }
  // Refresh each affected message once, grouped by channel + message.
  const byMessage = new Map();
  for (const row of inserted) {
    const key = `${row.channelId}:${row.messageId}`;
    if (!byMessage.has(key)) byMessage.set(key, []);
    byMessage.get(key).push(row);
  }
  for (const group of byMessage.values()) {
    const { channelId, messageId } = group[0];
    try {
      await refreshMessageButtons(channelId, messageId, discord, guildId);
    } catch (err) {
      for (const row of group) await deleteMappingRow({ guildId, messageId, emoji: row.emoji });
      const detail = err.response?.data?.message || err.message || 'unknown error';
      for (const row of group) results[row.index] = { ok: false, error: `Discord refused the button update (${detail}) — the mapping was not kept.` };
      continue;
    }
    // 1.15.37: the refresh built buttons from the DB — verify every row in
    // this group actually persisted before reporting it saved. The insert
    // check above should already guarantee it; this catches anything that
    // slipped through, so a batch can never again report "11 added" when
    // only 2 rows are stored. A row missing here is marked failed (the
    // good rows stay ok — nothing is rolled back over a mismatch). A null
    // read means the verification itself failed, which is reported as
    // unconfirmed rather than claimed either way.
    const readBack = await db.query(
      'SELECT emoji FROM reaction_roles WHERE guild_id = ? AND message_id = ?',
      [guildId, messageId],
    );
    if (readBack === null) {
      for (const row of group) results[row.index] = { ok: false, error: `The mapping for ${row.emoji} may have saved, but the result could not be confirmed — check the Reaction Roles list and try adding it again if it is missing.` };
      continue;
    }
    const persisted = new Set(readBack.map((r) => r.emoji));
    for (const row of group) {
      if (persisted.has(row.emoji)) results[row.index] = { ok: true };
      else results[row.index] = { ok: false, error: `The mapping for ${row.emoji} did not save to the database — please try adding it again.` };
    }
  }
  return results;
}

// Bulk remove (1.15.33). `rows` are mapping rows already fetched by the
// route ({channelId, messageId, emoji}). Deletes every row, then refreshes
// each affected message's buttons exactly once (grouped by message, same
// buildRows() path). Returns per-row results aligned with `rows`:
// { ok: true, messageGone } or { ok: false, error }. A message already gone
// from Discord (404 / Unknown Message) still counts as removed — the mapping
// is gone either way. Any other button-update failure leaves the row deleted
// but reports a warning (the stale button clears on the message's next
// refresh) instead of pretending the removal failed.
async function removeMappingsBatch({ guildId, rows }, discord) {
  // Rows arrive in either shape: the bulk-delete route passes raw mysql2
  // rows (snake_case: message_id, channel_id), while the single remove
  // normalizes to camelCase first. The helper used to read only camelCase,
  // so a raw row made the DELETE run with message_id = undefined — mysql2
  // threw, db.query() swallowed it, and the route reported success while
  // nothing was deleted (1.15.34). Normalize here, at the choke point, so
  // no caller can hit that mismatch again.
  const normalized = (rows || []).map((row) => ({
    id: row.id,
    channelId: row.channelId ?? row.channel_id,
    messageId: row.messageId ?? row.message_id,
    emoji: row.emoji,
  }));
  const results = normalized.map(() => null);
  const deleted = [];
  for (let i = 0; i < normalized.length; i++) {
    const row = normalized[i];
    await db.query('DELETE FROM reaction_roles WHERE guild_id = ? AND message_id = ? AND emoji = ?', [guildId, row.messageId, row.emoji]);
    deleted.push({ ...row, index: i });
  }
  const byMessage = new Map();
  for (const row of deleted) {
    const key = `${row.channelId}:${row.messageId}`;
    if (!byMessage.has(key)) byMessage.set(key, []);
    byMessage.get(key).push(row);
  }
  for (const group of byMessage.values()) {
    const { channelId, messageId } = group[0];
    try {
      await refreshMessageButtons(channelId, messageId, discord, guildId);
      for (const row of group) results[row.index] = { ok: true, messageGone: false };
    } catch (err) {
      const status = err.response?.status;
      const code = err.response?.data?.code;
      if (status === 404 || code === 10008) {
        for (const row of group) results[row.index] = { ok: true, messageGone: true };
      } else {
        const detail = err.response?.data?.message || err.message || 'unknown error';
        for (const row of group) results[row.index] = { ok: true, messageGone: false, warning: `Button update failed (${detail}) — the button may linger until the message's buttons are next refreshed.` };
      }
    }
  }
  return results;
}

// Remove one mapping (1.15.33): delete the row, then refresh the message's
// buttons through the same buildRows() the bot uses, so the removed button
// disappears from the message. If the message itself is already gone from
// Discord (404 / Unknown Message), the delete still succeeds — the mapping
// is gone either way.
async function removeMapping({ guildId, channelId, messageId, emoji }, discord) {
  const [result] = await removeMappingsBatch({ guildId, rows: [{ channelId, messageId, emoji }] }, discord);
  return result;
}

// Edit one mapping in place (2.2.1): move it to another channel/message,
// change its emoji and/or role, then refresh the buttons on BOTH affected
// messages through the same buildRows() path — the old message (when the
// channel/message changed) and the new one. The mapping being edited never
// counts against itself in the duplicate check. A message already gone
// from Discord still counts as moved — the row is the source of truth —
// and the result carries a warning naming it instead of failing.
async function updateMapping({ guildId, mappingId, channelId, messageId, emoji, roleId, exclusive, botUserId }, discord) {
  const found = await db.query('SELECT * FROM reaction_roles WHERE guild_id = ? AND id = ?', [guildId, mappingId]);
  const existing = found?.[0];
  if (!existing) fail(404, 'That mapping no longer exists.');
  // Snapshot the old location BEFORE the UPDATE — the fetched row object
  // must not be trusted after the write (a DB layer returning the same
  // object identity would otherwise make "old" equal "new" here).
  const oldChannelId = existing.channel_id;
  const oldMessageId = existing.message_id;
  const ctx = batchContext(discord, guildId);
  await validateMappingForInsert({ guildId, channelId, messageId, emoji, botUserId, excludeId: existing.id }, ctx);
  const { error } = await db.queryDetailed(
    'UPDATE reaction_roles SET channel_id = ?, message_id = ?, emoji = ?, role_id = ?, exclusive = ? WHERE guild_id = ? AND id = ?',
    [channelId, messageId, emoji, roleId, exclusive ? 1 : 0, guildId, mappingId],
  );
  if (error) fail(500, `The mapping could not be saved — ${dbReason(error)}.`);
  // Refresh both messages (old first, so a failure there never blocks the
  // new one's buttons). Same tolerance as the remove path: a gone message
  // is a warning, any other button-update failure is a warning too — the
  // stale button clears on the message's next refresh.
  const warnings = [];
  const targets = [{ channelId: oldChannelId, messageId: oldMessageId, label: 'old' }];
  if (`${channelId}:${messageId}` !== `${oldChannelId}:${oldMessageId}`) {
    targets.push({ channelId, messageId, label: 'new' });
  }
  for (const t of targets) {
    try {
      await refreshMessageButtons(t.channelId, t.messageId, discord, guildId);
    } catch (err) {
      const status = err.response?.status;
      const code = err.response?.data?.code;
      if (status === 404 || code === 10008) warnings.push(`The ${t.label} message is already gone from Discord — its buttons could not be updated.`);
      else {
        const detail = err.response?.data?.message || err.message || 'unknown error';
        warnings.push(`The ${t.label} message's buttons could not be updated (${detail}) — they will refresh next time the message is re-applied.`);
      }
    }
  }
  return { messageId, channelId, oldMessageId, warning: warnings.join(' ') || undefined };
}

function embedColorToHex(color) {
  if (typeof color !== 'number') return '';
  return `#${color.toString(16).padStart(6, '0')}`;
}

// Fetch a reaction-role message's live embed for editing (2.2.1).
// Reaction-role messages were posted by /reactionroles-setup, so they are
// NOT in the built-embeds table — the embed is read live from Discord
// instead. Returns { hasEmbed: false } for a plain-text message, or the
// embed's title, description and color. Throws a user-facing Error when
// the message is gone or wasn't posted by the bot.
async function getReactionRoleEmbed({ channelId, messageId, botUserId }, discord) {
  const message = await discord.getMessage(channelId, messageId).catch(() => null);
  if (!message) fail(404, 'That message no longer exists in Discord.');
  if (message.author?.id !== botUserId) fail(400, "That message wasn't posted by the bot.");
  const embed = (message.embeds || [])[0];
  if (!embed) return { hasEmbed: false };
  return { hasEmbed: true, title: embed.title || '', description: embed.description || '', color: embedColorToHex(embed.color) };
}

// Edit a reaction-role message's embed in place (2.2.1): overlay the new
// title/description/color on the live embed (other embed fields — footer,
// fields, author, thumbnail — are kept) and PATCH it back. Only the embed
// is replaced; components (the role buttons) are never touched, so the
// message keeps working as a reaction-role panel.
async function updateReactionRoleEmbed({ channelId, messageId, title, description, color, botUserId }, discord) {
  const message = await discord.getMessage(channelId, messageId).catch(() => null);
  if (!message) fail(404, 'That message no longer exists in Discord.');
  if (message.author?.id !== botUserId) fail(400, "That message wasn't posted by the bot.");
  const embed = (message.embeds || [])[0];
  if (!embed) fail(400, 'That message has no embed to edit.');
  const next = { ...embed };
  if (title !== undefined) {
    const t = String(title).slice(0, 256);
    if (t) next.title = t; else delete next.title;
  }
  if (description !== undefined) {
    const d = String(description).slice(0, 4096);
    if (d) next.description = d; else delete next.description;
  }
  if (color !== undefined && color !== '') {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) fail(400, 'Color must be a hex code like #5865f2.');
    next.color = parseInt(color.slice(1), 16);
  }
  await discord.patchMessage(channelId, messageId, { embeds: [next] });
  return { messageId, channelId };
}

module.exports = { emojiLabel, emojiButton, exclusiveRemovals, panelEmbedFromExisting, getMappings, listGuildMappings, isMessageEnabled, buildRows, resolveEmojiInput, validateEmojiAgainstGuild, addMapping, addMappingsBatch, removeMapping, removeMappingsBatch, updateMapping, getReactionRoleEmbed, updateReactionRoleEmbed, refreshMessageButtons, roleNameResolverFromGuild, roleNameResolverFromRest };
