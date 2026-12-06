// Shared plumbing for /poll-refresh and /poll-edit (2.0.1): identify the
// poll from a message ID or link (same pattern as /poll-results), then
// enforce the permission rule — only the poll creator or a member with
// Manage Messages may refresh or edit a poll.
const { PermissionFlagsBits } = require('discord.js');
const { errorEmbed } = require('./embeds');
const { getPollByMessage } = require('./polls');

function parsePollMessageId(ref) {
  const link = /discord\.com\/channels\/\d+\/\d+\/(\d+)/.exec(ref || '');
  const messageId = link ? link[1] : (ref || '').trim();
  return /^\d{17,20}$/.test(messageId) ? messageId : null;
}

// Returns { poll } on success, or { error } with an embed the caller should
// reply with (ephemerally). The caller owns the reply.
async function resolveManagedPoll(interaction) {
  const messageId = parsePollMessageId(interaction.options.getString('message'));
  if (!messageId) return { error: errorEmbed('Bad reference', 'Give a poll message ID or a full Discord message link.') };
  const poll = await getPollByMessage(messageId);
  if (!poll || poll.guild_id !== interaction.guildId) return { error: errorEmbed('Poll not found', 'No poll with that message ID in this server.') };
  const isCreator = poll.created_by === interaction.user.id;
  const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages);
  if (!isCreator && !canManage) return { error: errorEmbed('Not your poll', 'Only the poll creator or someone with Manage Messages can do that.') };
  return { poll };
}

module.exports = { parsePollMessageId, resolveManagedPoll };
