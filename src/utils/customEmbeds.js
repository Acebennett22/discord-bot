// Embed builder (1.7.8): build embeds via modal, post them, and re-edit
// them later. Stored in the embeds table so the dashboard can list/edit
// them too. Only embeds the bot itself posted can be edited.
const { EmbedBuilder } = require('discord.js');
const db = require('./database');
const { parseJsonObject } = require('./jsonColumns');

function buildEmbedFromData(data) {
  const embed = new EmbedBuilder();
  if (data.title) embed.setTitle(data.title.slice(0, 256));
  if (data.description) embed.setDescription(data.description.slice(0, 4096));
  if (data.color) {
    const color = data.color.startsWith('#') ? data.color : `#${data.color}`;
    if (/^#[0-9a-fA-F]{6}$/.test(color)) embed.setColor(color);
  }
  if (data.image && /^https?:\/\//.test(data.image)) embed.setImage(data.image);
  if (data.thumbnail && /^https?:\/\//.test(data.thumbnail)) embed.setThumbnail(data.thumbnail);
  // 2.2.28: creator-form shape (authorName/footerText/fields) alongside the
  // original /embed shape (footer) — tracked Embed Creator sends use these.
  if (data.authorName) embed.setAuthor({ name: String(data.authorName).slice(0, 256), iconURL: /^https?:\/\//.test(data.authorIcon || '') ? data.authorIcon : undefined });
  const footerText = data.footerText || data.footer;
  if (footerText) embed.setFooter({ text: String(footerText).slice(0, 2048), iconURL: /^https?:\/\//.test(data.footerIcon || '') ? data.footerIcon : undefined });
  if (Array.isArray(data.fields) && data.fields.length) {
    embed.addFields(data.fields.slice(0, 25).filter((f) => f && f.name && f.value)
      .map((f) => ({ name: String(f.name).slice(0, 256), value: String(f.value).slice(0, 1024), inline: Boolean(f.inline) })));
  }
  embed.setTimestamp();
  return embed;
}

async function saveEmbed(guildId, channelId, messageId, data, createdBy) {
  const res = await db.query(
    'INSERT INTO embeds (guild_id, message_id, channel_id, embed_json, created_by) VALUES (?, ?, ?, ?, ?)',
    [guildId, messageId, channelId, JSON.stringify(data), createdBy],
  );
  return res?.insertId ?? null;
}

async function getEmbed(id, guildId) {
  if (!db.isEnabled()) return null;
  const rows = await db.query('SELECT * FROM embeds WHERE id = ? AND guild_id = ?', [id, guildId]);
  if (!rows?.length) return null;
  const row = rows[0];
  // 2.0.0 (H-01): mysql2 returns the JSON column already parsed — a bare
  // JSON.parse() threw and the catch wiped the embed, so the edit form
  // loaded blank and saving it overwrote the stored embed (and patched
  // the live Discord message to match).
  row.data = parseJsonObject(row.embed_json);
  return row;
}

async function getEmbedByMessage(guildId, messageId) {
  if (!db.isEnabled()) return null;
  const rows = await db.query('SELECT * FROM embeds WHERE guild_id = ? AND message_id = ?', [guildId, messageId]);
  if (!rows?.length) return null;
  const row = rows[0];
  row.data = parseJsonObject(row.embed_json);
  return row;
}

async function listEmbeds(guildId, limit = 25) {
  if (!db.isEnabled()) return [];
  return (await db.query('SELECT * FROM embeds WHERE guild_id = ? ORDER BY updated_at DESC LIMIT ?', [guildId, limit])) || [];
}

async function updateEmbed(id, guildId, data) {
  await db.query('UPDATE embeds SET embed_json = ? WHERE id = ? AND guild_id = ?', [JSON.stringify(data), id, guildId]);
}

async function deleteEmbed(id, guildId) {
  const res = await db.query('DELETE FROM embeds WHERE id = ? AND guild_id = ?', [id, guildId]);
  return (res?.affectedRows || 0) > 0;
}

// 2.2.28: track a sent/edited embed by message — insert if new, refresh the
// stored JSON + channel if this message is already tracked (creator sends,
// edit-by-message-ID). No unique key on (guild_id, message_id) in the
// shipped schema, so this is read-then-write.
async function upsertEmbedByMessage(guildId, channelId, messageId, data, createdBy) {
  if (!db.isEnabled()) return null;
  const existing = await getEmbedByMessage(guildId, messageId).catch(() => null);
  if (existing) {
    await db.query('UPDATE embeds SET channel_id = ?, embed_json = ? WHERE id = ? AND guild_id = ?',
      [channelId, JSON.stringify(data), existing.id, guildId]);
    return existing.id;
  }
  return saveEmbed(guildId, channelId, messageId, data, createdBy);
}

module.exports = { buildEmbedFromData, saveEmbed, getEmbed, getEmbedByMessage, listEmbeds, updateEmbed, deleteEmbed, upsertEmbedByMessage };
