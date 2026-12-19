// Ticket helpers: DB records, permission checks, channel creation, close/reopen.
const errorLogger = require('./errorLogger');
// Ticket channels are deleted 60 seconds after closing (after the transcript
// is generated), unless reopened in that window — see reopenTicket().
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  ChannelType, PermissionsBitField,
} = require('discord.js');
const db = require('./database');
const { getGuildSettings } = require('./guildSettings');
const { resolveLogChannel } = require('./logChannels');
const { generateTranscript } = require('./transcript');
const { infoEmbed, successEmbed } = require('./embeds');

const pendingDeletions = new Map(); // channelId -> timeout

// Ticket panel button label (1.15.27): per-guild, stored in guild_settings
// as ticket_button_label. Empty/unset means the default below.
const DEFAULT_TICKET_BUTTON_LABEL = 'Create Ticket';
const MAX_TICKET_BUTTON_LABEL_LENGTH = 80;

// Returns an error string, or null when the value is fine. Empty (after
// trim) is valid — it resets the label to the default.
function validateTicketButtonLabel(value) {
  const label = String(value ?? '').trim();
  if (label.length > MAX_TICKET_BUTTON_LABEL_LENGTH) return 'Ticket button label must be 80 characters or fewer.';
  return null;
}

// Resolve the label to put on a panel button for this guild.
function resolveTicketButtonLabel(settings) {
  const label = String(settings?.ticketButtonLabel ?? '').trim();
  return label || DEFAULT_TICKET_BUTTON_LABEL;
}

// Build the <@&role> mentions for a ticket's ping roles, skipping roles
// that no longer exist in the guild. Used by the ticket-create handler.
async function buildTicketPingMentions(guild, roleIds) {
  const mentions = [];
  for (const roleId of normalizePingRoleIds(roleIds)) {
    const role = guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId).catch(() => null);
    if (role) mentions.push(`<@&${role.id}>`);
  }
  return mentions;
}

async function getTicketByChannel(channelId) {
  if (!db.isEnabled()) return null;
  const rows = await db.query('SELECT * FROM tickets WHERE channel_id = ? ORDER BY id DESC LIMIT 1', [channelId]);
  return rows?.[0] || null;
}

// 2.0.0 (L-05): a user's currently open ticket, if any — one open ticket
// per user per guild (see the create-modal handler).
async function getOpenTicketForUser(guildId, userId) {
  if (!db.isEnabled()) return null;
  const rows = await db.query(
    "SELECT * FROM tickets WHERE guild_id = ? AND user_id = ? AND status IN ('open', 'claimed') ORDER BY id DESC LIMIT 1",
    [guildId, userId],
  );
  return rows?.[0] || null;
}

async function createTicketRecord(guildId, channelId, userId, subject, panelId = null) {
  if (!db.isEnabled()) return null;
  try {
    await db.query(
      'INSERT INTO tickets (guild_id, channel_id, user_id, subject, status, panel_id) VALUES (?, ?, ?, ?, \'open\', ?)',
      [guildId, channelId, userId, subject, panelId || null],
    );
  } catch {
    // panel_id column not yet migrated — fall back to the legacy insert.
    await db.query(
      'INSERT INTO tickets (guild_id, channel_id, user_id, subject, status) VALUES (?, ?, ?, ?, \'open\')',
      [guildId, channelId, userId, subject],
    );
  }
  const rows = await db.query('SELECT * FROM tickets WHERE channel_id = ? ORDER BY id DESC LIMIT 1', [channelId]);
  return rows?.[0] || null;
}

// Per-panel ticket ping roles (1.16.21): when a ticket is created from a
// panel, the bot pings the panel's configured roles in the new ticket
// channel. A panel can have several. mysql2 returns JSON columns already
// parsed as arrays (see the 1.16.19 note), but a value stored as a string
// or read before the column exists still has to work — normalize every
// shape to a deduped array of numeric role ids.
function normalizePingRoleIds(value) {
  let arr = [];
  if (Array.isArray(value)) arr = value;
  else if (typeof value === 'string' && value.trim()) {
    try { const parsed = JSON.parse(value); if (Array.isArray(parsed)) arr = parsed; } catch { arr = []; }
  }
  const seen = new Set();
  return arr.map((v) => String(v)).filter((v) => /^\d+$/.test(v) && !seen.has(v) && seen.add(v));
}

// Which roles to ping for a ticket opened from `panel` (null = the legacy
// default panel). The panel's own roles win; otherwise the global
// ticketPingRoleIds from guild settings; otherwise no ping. The panel's
// staff role is never pinged unless it was explicitly configured here.
function resolveTicketPingRoles(panel, settings) {
  const fromPanel = normalizePingRoleIds(panel?.ping_role_ids);
  if (fromPanel.length) return fromPanel;
  return normalizePingRoleIds(settings?.ticketPingRoleIds);
}

// Multi-ticket panels (1.11.5): a guild can have several panels, each with
// its own category, staff role, and topic. The legacy single panel is the
// "default" panel (panel_id NULL).
async function createPanel(guildId, { channelId, categoryId, staffRoleId, title, description, createdBy, pingRoleIds }) {
  if (!db.isEnabled()) return null;
  const pingJson = JSON.stringify(normalizePingRoleIds(pingRoleIds));
  try {
    const res = await db.query(
      'INSERT INTO ticket_panels (guild_id, channel_id, category_id, staff_role_id, title, description, created_by, ping_role_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [guildId, channelId, categoryId || null, staffRoleId || null, title, description || null, createdBy || null, pingJson],
    );
    const rows = await db.query('SELECT * FROM ticket_panels WHERE id = ?', [res.insertId]);
    return rows?.[0] || null;
  } catch {
    // ping_role_ids column not yet migrated — fall back to the legacy insert.
    const res = await db.query(
      'INSERT INTO ticket_panels (guild_id, channel_id, category_id, staff_role_id, title, description, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [guildId, channelId, categoryId || null, staffRoleId || null, title, description || null, createdBy || null],
    );
    const rows = await db.query('SELECT * FROM ticket_panels WHERE id = ?', [res.insertId]);
    return rows?.[0] || null;
  }
}

// Replace a panel's ping roles (dashboard). Returns the panel, or null
// when it does not exist.
async function setPanelPingRoles(guildId, panelId, pingRoleIds) {
  if (!db.isEnabled()) return null;
  const panel = await getPanel(guildId, panelId);
  if (!panel) return null;
  await db.query('UPDATE ticket_panels SET ping_role_ids = ? WHERE id = ?', [JSON.stringify(normalizePingRoleIds(pingRoleIds)), panelId]);
  return getPanel(guildId, panelId);
}

async function listPanels(guildId) {
  if (!db.isEnabled()) return [];
  return (await db.query('SELECT * FROM ticket_panels WHERE guild_id = ? ORDER BY id', [guildId])) || [];
}

async function getPanel(guildId, id) {
  if (!db.isEnabled()) return null;
  const rows = await db.query('SELECT * FROM ticket_panels WHERE guild_id = ? AND id = ?', [guildId, id]);
  return rows?.[0] || null;
}

async function deletePanel(guildId, id) {
  if (!db.isEnabled()) return null;
  const panel = await getPanel(guildId, id);
  if (!panel) return null;
  await db.query('DELETE FROM ticket_panels WHERE id = ?', [id]);
  return panel;
}

async function nextTicketNumber(guildId) {
  if (!db.isEnabled()) return Math.floor(Math.random() * 9000) + 1000;
  const rows = await db.query('SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ?', [guildId]);
  return (rows?.[0]?.n || 0) + 1;
}

function isSupport(member, ticket, settings) {
  if (!member) return false;
  if (member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
  if (settings.ticketSupportRoleId && member.roles.cache.has(settings.ticketSupportRoleId)) return true;
  return false;
}

function canManageTicket(member, ticket, settings) {
  if (!ticket) return false;
  if (ticket.user_id === member.id) return true;
  return isSupport(member, ticket, settings);
}

function ticketPanelEmbed(title, description, label) {
  const buttonLabel = label || DEFAULT_TICKET_BUTTON_LABEL;
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🎫 ${title || 'Support Tickets'}`)
    .setDescription(description || `Need help? Click **${buttonLabel}** below and tell us what's going on.\n\nA private channel will be created just for you and the support team.`);
}

function ticketPanelRow(panelId, label) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(panelId ? `ticket_create:${panelId}` : 'ticket_create').setLabel(label || DEFAULT_TICKET_BUTTON_LABEL).setStyle(ButtonStyle.Primary).setEmoji('🎫'),
  );
}

function ticketControlRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket_close').setLabel('Close').setStyle(ButtonStyle.Danger).setEmoji('🔒'),
    new ButtonBuilder().setCustomId('ticket_claim').setLabel('Claim').setStyle(ButtonStyle.Success).setEmoji('🙋'),
    new ButtonBuilder().setCustomId('ticket_add_user').setLabel('Add User').setStyle(ButtonStyle.Secondary).setEmoji('➕'),
  );
}

function ticketOpenEmbed(ticket, creatorTag) {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🎫 Ticket #${ticket?.id ?? '—'} — ${ticket?.subject || 'Support'}`)
    .setDescription(`Opened by **${creatorTag}** (<@${ticket?.user_id}>).\n\nPlease describe your issue and a staff member will be with you shortly.`)
    .addFields({ name: 'Subject', value: ticket?.subject || '—', inline: true });
}

async function createTicketChannel(guild, creator, subject, settings, opts = {}) {
  const number = await nextTicketNumber(guild.id);
  const name = `ticket-${creator.username.toLowerCase().replace(/[^a-z0-9-]/g, '')}-${number}`.slice(0, 100);
  const categoryId = opts.categoryId || settings.ticketCategoryId;
  const supportRoleId = opts.supportRoleId || settings.ticketSupportRoleId;
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionsBitField.Flags.ViewChannel] },
    { id: creator.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] },
    { id: guild.members.me.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ManageChannels] },
  ];
  if (supportRoleId) {
    overwrites.push({ id: supportRoleId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] });
  }
  const channel = await guild.channels.create({
    name,
    type: ChannelType.GuildText,
    parent: categoryId || undefined,
    permissionOverwrites: overwrites,
    topic: `Ticket for ${creator.tag} — ${subject}`,
  });
  return channel;
}

async function closeTicket(interaction, channel, ticket, reason, closedBy) {
  const settings = await getGuildSettings(channel.guildId);
  // 2.0.0 (M-07): claim the close atomically FIRST — exactly one close
  // wins even when two closes race (button + slash, double-click). A
  // second close is a no-op: no second transcript, log message, DM,
  // rating prompt, or deletion timer.
  if (ticket) {
    if (db.isEnabled()) {
      const { rows, error } = await db.queryDetailed(
        "UPDATE tickets SET status = 'closed', closed_at = CURRENT_TIMESTAMP, transcript_path = NULL WHERE id = ? AND status IN ('open', 'claimed')",
        [ticket.id],
      );
      if (error) {
        await errorLogger.log({ level: 'error', guildId: channel.guildId, commandName: 'ticket-close', message: `Close claim failed for ticket #${ticket.id}: ${error.message} — proceeding without the atomic guard.` });
      } else if (!rows || rows.affectedRows === 0) {
        return { alreadyClosed: true, transcript: null, transcriptFailed: false };
      }
    } else if (ticket.status === 'closed') {
      return { alreadyClosed: true, transcript: null, transcriptFailed: false };
    }
  }
  // Cancel any pending deletion (reopen path) — this is a fresh close.
  if (pendingDeletions.has(channel.id)) { clearTimeout(pendingDeletions.get(channel.id)); pendingDeletions.delete(channel.id); }

  // Lock the channel: only staff can still see/send.
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, { ViewChannel: false }).catch(() => {});
  if (ticket?.user_id) {
    await channel.permissionOverwrites.edit(ticket.user_id, { SendMessages: false }).catch(() => {});
  }

  // Transcript. 2.0.0 (M-10): retry once — until a transcript exists the
  // channel is the only copy, so a failed generation must not silently
  // lead to deletion (see the timer below).
  let transcript = null;
  let transcriptFailed = false;
  for (let attempt = 0; attempt < 2 && !transcript; attempt++) {
    try { transcript = await generateTranscript(channel, ticket); }
    catch (err) { await errorLogger.log({ level: 'error', guildId: channel.guildId, commandName: 'ticket-close', message: `Transcript failed (attempt ${attempt + 1}): ${err.message}`, stack: err.stack }); }
  }
  if (!transcript) transcriptFailed = true;

  if (db.isEnabled() && ticket) {
    await db.query(
      'UPDATE tickets SET transcript_path = ? WHERE id = ?',
      [transcript?.filePath || null, ticket.id],
    );
    // Index the transcript for the Staff → Transcripts dashboard page.
    if (transcript?.filePath) {
      const { indexTranscript } = require('./transcripts');
      await indexTranscript({
        guildId: channel.guildId, ticketId: ticket.id, userId: ticket.user_id,
        closedBy: closedBy?.id || null, filePath: transcript.filePath,
      }).catch(() => {});
    }
  }

  // Send transcript to the ticket log channel + DM the creator. 1.16.20:
  // the ticket log channel — per-type channel if set, else the master log
  // channel, else nowhere.
  const logChannelId = await resolveLogChannel(channel.guildId, 'ticket');
  if (logChannelId) {
    const logChannel = channel.guild.channels.cache.get(logChannelId)
      || await channel.guild.channels.fetch(logChannelId).catch(() => null);
    if (logChannel?.isTextBased()) {
      const reopenRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ticket_reopen:${channel.id}`).setLabel('Reopen Ticket').setStyle(ButtonStyle.Success).setEmoji('🔓'),
      );
      const files = transcript ? [{ attachment: transcript.filePath, name: transcript.filename }] : [];
      await logChannel.send({
        embeds: [infoEmbed(`📄 Ticket closed — #${channel.name}`, `Closed by ${closedBy.tag}. Reason: ${reason || 'No reason given'}. ${transcript ? `${transcript.messageCount} messages in transcript.` : 'Transcript unavailable.'}\nReopen within 60 seconds before the channel is deleted.`)],
        files,
        components: [reopenRow],
      }).catch(() => {});
    }
  }
  if (ticket?.user_id && transcript) {
    const creator = await channel.guild.members.fetch(ticket.user_id).catch(() => null);
    if (creator) {
      await creator.send({ embeds: [infoEmbed('Ticket closed', `Your ticket **#${channel.name}** was closed. Here's the transcript:`)], files: [{ attachment: transcript.filePath, name: transcript.filename }] }).catch(() => {});
    }
  }
  // Ticket ratings (1.8.2): DM the creator a 1–5 star prompt. Skips silently
  // when DMs are closed.
  if (ticket?.user_id) {
    const { promptRating } = require('./ticketRatings');
    await promptRating(interaction.client, channel.guildId, ticket.id, ticket.user_id, channel.name).catch(() => {});
  }

  await channel.send({ embeds: [infoEmbed('Ticket closed', `🔒 This ticket was closed by ${closedBy.tag}. Reason: ${reason || 'No reason given'}. ${transcriptFailed ? '⚠️ The transcript could not be generated, so this channel will NOT be deleted — staff can retry closing once the issue is fixed.' : 'The channel will be deleted in 60 seconds unless reopened.'}`)] }).catch(() => {});

  // 2.0.0 (M-10): never arm the deletion timer without a transcript —
  // the channel is the only copy left.
  if (transcriptFailed) {
    return { alreadyClosed: false, transcript: null, transcriptFailed: true };
  }
  // Delete after 60s unless reopened.
  const timeout = setTimeout(() => {
    pendingDeletions.delete(channel.id);
    channel.delete('Ticket closed').catch(() => {});
  }, 60_000);
  pendingDeletions.set(channel.id, timeout);
  return { alreadyClosed: false, transcript, transcriptFailed: false };
}

async function reopenTicket(channel, ticket, reopenedBy, context = {}) {
  if (pendingDeletions.has(channel.id)) { clearTimeout(pendingDeletions.get(channel.id)); pendingDeletions.delete(channel.id); }
  // 2.2.30: overwrite/send failures here used to be swallowed silently
  // (error #9577 class) — log them with context instead. The reopen
  // itself still proceeds; only a failed announcement is reported back
  // so the caller can tell the user.
  const logContext = {
    guildId: channel.guildId || null,
    guildName: channel.guild?.name || null,
    customId: context.customId || null,
    userId: reopenedBy?.id || null,
    channelId: channel.id,
    ticketId: ticket?.id || null,
    categoryId: channel.parentId || null,
  };
  if (ticket?.user_id) {
    await channel.permissionOverwrites.edit(ticket.user_id, { SendMessages: true }).catch(async (err) => {
      await errorLogger.log({
        level: 'error', guildId: channel.guildId, userId: reopenedBy?.id,
        commandName: 'ticketInteraction',
        message: `Ticket reopen-overwrite failed: ${err.message}`, stack: err.stack,
        context: { stage: 'reopen-overwrite', ...logContext, targetUserId: ticket.user_id },
      }).catch(() => {});
    });
  }
  if (db.isEnabled() && ticket) {
    await db.query("UPDATE tickets SET status = 'open', closed_at = NULL WHERE id = ?", [ticket.id]);
  }
  let announcementFailed = false;
  await channel.send({ embeds: [successEmbed('Ticket reopened', `🔓 This ticket was reopened by ${reopenedBy.tag}.`)] }).catch(async (err) => {
    announcementFailed = true;
    await errorLogger.log({
      level: 'error', guildId: channel.guildId, userId: reopenedBy?.id,
      commandName: 'ticketInteraction',
      message: `Ticket reopen-send failed: ${err.message}`, stack: err.stack,
      context: { stage: 'reopen-send', ...logContext },
    }).catch(() => {});
  });
  return { announcementFailed };
}

module.exports = {
  getTicketByChannel, getOpenTicketForUser, createTicketRecord, nextTicketNumber,
  isSupport, canManageTicket,
  ticketPanelEmbed, ticketPanelRow, ticketControlRow, ticketOpenEmbed,
  createTicketChannel, closeTicket, reopenTicket, pendingDeletions,
  createPanel, listPanels, getPanel, deletePanel, setPanelPingRoles,
  normalizePingRoleIds, resolveTicketPingRoles, buildTicketPingMentions,
  DEFAULT_TICKET_BUTTON_LABEL, MAX_TICKET_BUTTON_LABEL_LENGTH,
  validateTicketButtonLabel, resolveTicketButtonLabel,
};
