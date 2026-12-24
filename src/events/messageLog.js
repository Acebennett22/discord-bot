// Message logging (modlog): deleted + edited messages are stored in MySQL
// and posted to the configured modlog channel. Content that looks like a
// token/password is redacted before it is stored or posted. Only logs when
// a modlog channel is set for the guild.
const { Events, AuditLogEvent } = require('discord.js');
const db = require('../utils/database');
const { fetchLogChannel } = require('../utils/logChannels');
const { infoEmbed } = require('../utils/embeds');
const { resolveActor } = require('../utils/resolveActor');

const SECRET_PATTERN = /(token|password|passwd|secret|api[-_]?key|apikey|auth)[\s=:]+[^\s]{4,}/gi;
const DISCORD_TOKEN = /[MN][A-Za-z0-9_-]{23}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27}/g;

function redact(text) {
  if (!text) return text;
  return text.replace(SECRET_PATTERN, '$1: [REDACTED]').replace(DISCORD_TOKEN, '[REDACTED TOKEN]');
}

function excerpt(text, max = 1000) {
  if (!text) return '*[no text / embed only]*';
  return text.length > max ? text.slice(0, max) + '…' : text;
}

async function modlogChannel(guild) {
  // 1.16.20: the message log channel — per-type channel if set, else the
  // master log channel, else nowhere.
  return fetchLogChannel(guild, 'message');
}

// Who deleted a message (1.16.4). A mod (or the bot itself, e.g. a purge
// or automod) deleting someone else's message writes a MESSAGE_DELETE
// audit entry: executor = the deleter, target = the author, and the entry
// carries the channel — so the lookup matches both the author and the
// channel. A bulk delete writes one MESSAGE_BULK_DELETE entry instead,
// whose target is the channel, so that is the fallback. When the author
// deletes their own message Discord writes NO audit entry at all, so
// "no entry after the retry" honestly means self-deleted — the log says
// so instead of a bare 'unknown'.
async function resolveDeletedBy(message) {
  // H-13: a self-delete never writes a MessageDelete entry, so a first
  // fetch that finds nothing is final — skip the retry (one fetch
  // instead of two for the common case). A bulk delete always writes an
  // entry, so that lookup keeps its retry (the entry may lag the event).
  const byMod = await resolveActor(message.guild, AuditLogEvent.MessageDelete, message.author.id, {
    extraMatch: (e) => e.extra?.channel?.id === message.channelId,
    skipRetryWhenEmpty: true,
  });
  if (byMod !== 'unknown') return byMod;
  const byBulk = await resolveActor(message.guild, AuditLogEvent.MessageBulkDelete, message.channelId);
  if (byBulk !== 'unknown') return byBulk;
  return 'the author (deleted their own message)';
}

function deletedEmbed(message, deletedBy, content) {
  return infoEmbed('🗑️ Message deleted',
    `**Author:** ${message.author.tag} (<@${message.author.id}>)\n**Deleted by:** ${deletedBy}\n**Channel:** <#${message.channelId}>\n**Content:**\n${excerpt(content)}`);
}

module.exports = [
  {
    name: Events.MessageDelete,
    async execute(message) {
      if (!message.guild || message.author?.bot || !db.isEnabled()) return;
      try {
        // Public hosting privacy: only store deleted/edited content when
        // the guild actually configured a message log channel (opt-in).
        const channel = await modlogChannel(message.guild);
        if (!channel) return;
        const content = redact(message.content || '');
        await db.query(
          "INSERT INTO message_logs (guild_id, message_id, channel_id, user_id, content, action) VALUES (?, ?, ?, ?, ?, 'deleted')",
          [message.guild.id, message.id, message.channelId, message.author.id, content || null],
        );
        // H-13 (d): the log post does not block on the actor lookup —
        // post with 'unknown', then edit in the resolved deleter (the
        // audit entry may lag the gateway event by a second or two).
        const sent = await channel.send({ embeds: [deletedEmbed(message, 'unknown', content)] }).catch(() => null);
        if (sent) {
          resolveDeletedBy(message).then((deletedBy) => {
            if (deletedBy && deletedBy !== 'unknown') sent.edit({ embeds: [deletedEmbed(message, deletedBy, content)] }).catch(() => {});
          }).catch(() => {});
        }
      } catch {}
    },
  },
  {
    name: Events.MessageUpdate,
    async execute(oldMessage, newMessage) {
      if (!newMessage.guild || newMessage.author?.bot || !db.isEnabled()) return;
      if (!oldMessage.content || oldMessage.content === newMessage.content) return;
      try {
        const channel = await modlogChannel(newMessage.guild);
        if (!channel) return;
        const oldContent = redact(oldMessage.content);
        const newContent = redact(newMessage.content || '');
        await db.query(
          "INSERT INTO message_logs (guild_id, message_id, channel_id, user_id, content, action, old_content, new_content) VALUES (?, ?, ?, ?, ?, 'edited', ?, ?)",
          [newMessage.guild.id, newMessage.id, newMessage.channelId, newMessage.author.id, newContent || null, oldContent, newContent],
        );
        const jump = `https://discord.com/channels/${newMessage.guild.id}/${newMessage.channelId}/${newMessage.id}`;
        await channel.send({
          embeds: [infoEmbed('✏️ Message edited',
            `**Author:** ${newMessage.author.tag} (<@${newMessage.author.id}>)\n**Channel:** <#${newMessage.channelId}> — [jump to message](${jump})\n**Before:**\n${excerpt(oldContent)}\n**After:**\n${excerpt(newContent)}`)],
        }).catch(() => {});
      } catch {}
    },
  },
  {
    // M-21: bulk deletes (e.g. /purge, /clear) fire MessageBulkDelete
    // instead of one MessageDelete per message, so without this handler
    // they left no modlog entry at all. Discord only sends the message
    // IDs for bulk deletes — content is available only for messages the
    // bot had cached, and that is recorded honestly below instead of
    // pretending the content was captured.
    name: Events.MessageBulkDelete,
    async execute(messages) {
      const first = messages?.first?.() || [...(messages?.values?.() || [])][0];
      if (!first?.guild || !db.isEnabled()) return;
      const guild = first.guild;
      const channelId = first.channelId;
      const list = [...(messages?.values?.() || [])];
      if (!list.length) return;
      try {
        const channel = await modlogChannel(guild);
        if (!channel) return;
        // Who did it: a bulk delete writes one MESSAGE_BULK_DELETE audit
        // entry whose target is the channel.
        const deletedBy = await resolveActor(guild, AuditLogEvent.MessageBulkDelete, channelId);
        // message_logs has no single author for a bulk row — user_id holds
        // the deleter's id (parsed out of resolveActor's "tag (<@id>)"
        // string) so the row stays attributable; 'unknown' when unresolvable.
        const deleterId = /<@(\d+)>/.exec(deletedBy)?.[1] || 'unknown';
        const ids = list.map((m) => m.id);
        const cached = list.filter((m) => m.content);
        const idList = ids.slice(0, 50).join(', ') + (ids.length > 50 ? ` …and ${ids.length - 50} more` : '');
        const summary = `Bulk delete of ${ids.length} message(s). Message IDs: ${idList}. `
          + `${cached.length} of ${ids.length} were cached (content available); content is unavailable for the rest.`;
        await db.query(
          "INSERT INTO message_logs (guild_id, message_id, channel_id, user_id, content, action) VALUES (?, ?, ?, ?, ?, 'bulk_deleted')",
          [guild.id, ids[0], channelId, deleterId, summary.slice(0, 2000)],
        );
        // Preserve what content the cache actually has (redacted, capped)
        // — usually nothing, since bulk-deleted messages are rarely cached.
        const excerpts = cached.slice(0, 3).map((m) => `• ${excerpt(redact(m.content), 200)}`).join('\n');
        await channel.send({
          embeds: [infoEmbed('🗑️ Messages bulk-deleted',
            `**Channel:** <#${channelId}>\n**Deleted by:** ${deletedBy}\n**Count:** ${ids.length}\n**Message IDs:**\n${idList}\n`
            + `**Content:** ${cached.length ? `available for ${cached.length} cached message(s) — see below` : 'unavailable (Discord only sends message IDs for bulk deletes, and none were cached)'}\n`
            + (excerpts ? `**Cached content:**\n${excerpts}` : ''))],
        }).catch(() => {});
      } catch {}
    },
  },
];
