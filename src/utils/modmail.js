// Modmail (1.4.6): users DM the bot, staff answer from a thread channel.
// Which guild? The bot is in many servers — a DM is routed to the first
// guild (in join order) where the user is a member and modmail is enabled.
// Threads are private channels in the configured category, visible only to
// staff (everyone denied) plus the support role if set.
const { ChannelType, PermissionsBitField } = require('discord.js');
const db = require('./database');
const { getGuildSettings } = require('./guildSettings');
const { infoEmbed } = require('./embeds');

async function findModmailGuild(client, userId) {
  for (const guild of client.guilds.cache.values()) {
    const settings = await getGuildSettings(guild.id).catch(() => null);
    if (!settings?.modmailEnabled) continue;
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member) return { guild, member, settings };
  }
  return null;
}

async function isBlocked(guildId, userId) {
  if (!db.isEnabled()) return false;
  const rows = await db.query('SELECT 1 FROM modmail_blocks WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  return Boolean(rows?.length);
}

async function getOpenThread(guildId, userId) {
  if (!db.isEnabled()) return null;
  const rows = await db.query("SELECT * FROM modmail_threads WHERE guild_id = ? AND user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", [guildId, userId]);
  return rows?.[0] || null;
}

// 2.0.0 (L-19): serialise thread creation per user — two DMs arriving
// near-simultaneously must not both see "no open thread" and open two
// channels + two DB rows. runSerialized chains the work per key; the
// caller re-checks for an open thread inside the lock.
const threadOpenLocks = new Map(); // `${guildId}:${userId}` -> promise
function runSerialized(key, fn) {
  const prev = threadOpenLocks.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  threadOpenLocks.set(key, run);
  run.finally(() => { if (threadOpenLocks.get(key) === run) threadOpenLocks.delete(key); });
  return run;
}

// 2.0.0 (M-25): message text for relay + logging, attachment URLs
// included — an attachment-only message is real content, not empty.
function relayText(message) {
  const text = (message.content || '').slice(0, 4000);
  const urls = [...(message.attachments?.values() || [])].map((a) => a.url).filter(Boolean);
  const body = [text, ...urls].join('\n').slice(0, 4000);
  return body || '(attachment only)';
}

async function openThread(client, guild, member, settings, user) {
  const name = `modmail-${user.username.toLowerCase().replace(/[^a-z0-9-]/g, '')}`.slice(0, 100);
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
    { id: guild.members.me.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ManageChannels] },
  ];
  if (settings.ticketSupportRoleId) {
    overwrites.push({ id: settings.ticketSupportRoleId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] });
  }
  const channel = await guild.channels.create({
    name, type: ChannelType.GuildText,
    parent: settings.modmailCategoryId || undefined,
    permissionOverwrites: overwrites,
    topic: `Modmail thread for ${user.tag} (${user.id})`,
  });
  await db.query(
    'INSERT INTO modmail_threads (guild_id, user_id, channel_id, status) VALUES (?, ?, ?, \'open\')',
    [guild.id, user.id, channel.id],
  );
  const rows = await db.query('SELECT * FROM modmail_threads WHERE channel_id = ? ORDER BY id DESC LIMIT 1', [channel.id]);
  const thread = rows?.[0];
  await channel.send({ embeds: [infoEmbed(`📬 Modmail — ${user.tag}`, `Opened by **${user.tag}** (<@${user.id}>).\n\nReply in this channel to message them back. Close with /modmail-close.`) ] }).catch(() => {});
  return thread;
}

async function relayDmToThread(client, message) {
  const found = await findModmailGuild(client, message.author.id);
  if (!found) return { handled: false };
  const { guild, settings } = found;
  if (await isBlocked(guild.id, message.author.id)) {
    await message.author.send('You are blocked from using modmail in this server.').catch(() => {});
    return { handled: true };
  }
  let thread = await getOpenThread(guild.id, message.author.id);
  if (!thread) {
    // 2.0.0 (L-19): re-check inside the per-user lock — a concurrent DM
    // may have opened the thread while this one was waiting.
    thread = await runSerialized(`${guild.id}:${message.author.id}`, async () => {
      const existing = await getOpenThread(guild.id, message.author.id);
      return existing || openThread(client, guild, found.member, settings, message.author);
    });
  }
  if (!thread?.channel_id) return { handled: false };
  const channel = await guild.channels.fetch(thread.channel_id).catch(() => null);
  if (!channel?.isTextBased()) return { handled: false };
  const text = relayText(message);
  await db.query(
    'INSERT INTO modmail_messages (thread_id, author_id, author_type, content) VALUES (?, ?, \'user\', ?)',
    [thread.id, message.author.id, text],
  ).catch(() => {});
  await channel.send({ embeds: [infoEmbed(`📩 ${message.author.tag}`, text)] }).catch(() => {});
  return { handled: true };
}

async function relayThreadToDm(client, message) {
  if (!db.isEnabled()) return false;
  const rows = await db.query("SELECT * FROM modmail_threads WHERE channel_id = ? AND status = 'open'", [message.channelId]);
  const thread = rows?.[0];
  if (!thread) return false;
  // 2.0.0 (M-24): only staff replies reach the user. Anything else typed
  // in the thread — a non-staff member added for context, the bot's own
  // embeds — must never leak into the user's DM.
  const settings = await getGuildSettings(message.guild.id).catch(() => null);
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  const { isSupport } = require('./tickets');
  if (!isSupport(member, null, settings || {})) return false;
  // Staff-only internal note: "!note ..." is logged for staff history but
  // never relayed to the user.
  const isNote = message.content.trim().toLowerCase().startsWith('!note ');
  const text = relayText(message);
  const user = await client.users.fetch(thread.user_id).catch(() => null);
  if (!user) return false;
  await db.query(
    'INSERT INTO modmail_messages (thread_id, author_id, author_type, content) VALUES (?, ?, \'staff\', ?)',
    [thread.id, message.author.id, isNote ? message.content.trim().slice(6).trim().slice(0, 4000) || '(empty note)' : text],
  ).catch(() => {});
  if (isNote) return true;
  await user.send({ embeds: [infoEmbed(`📬 Staff reply — ${message.guild.name}`, text)] }).catch(() => {});
  return true;
}

async function closeThread(client, guild, thread, closedBy, reason) {
  await db.query("UPDATE modmail_threads SET status = 'closed', closed_at = CURRENT_TIMESTAMP, closed_by = ? WHERE id = ?", [closedBy?.id || null, thread.id]);
  const user = await client.users.fetch(thread.user_id).catch(() => null);
  if (user) {
    await user.send({ embeds: [infoEmbed(`📬 Modmail closed — ${guild.name}`, `Your modmail thread has been closed.${reason ? `\nReason: ${reason}` : ''}\n\nDM the bot again if you need anything else.`)] }).catch(() => {});
  }
  const channel = await guild.channels.fetch(thread.channel_id).catch(() => null);
  if (channel) {
    await channel.send({ embeds: [infoEmbed('Thread closed', `Closed by ${closedBy?.tag || 'staff'}.${reason ? ` Reason: ${reason}` : ''} The channel will be deleted shortly.`)] }).catch(() => {});
    setTimeout(() => channel.delete('Modmail thread closed').catch(() => {}), 30_000);
  }
  return true;
}

module.exports = { findModmailGuild, isBlocked, getOpenThread, openThread, relayDmToThread, relayThreadToDm, closeThread };
