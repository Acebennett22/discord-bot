// /poll-refresh (2.0.1): re-render a poll message from the stored
// database row — the embed with the current tally, plus the current buttons
// (fresh counts) for button polls, or the reactions for reaction polls.
// Fixes a stale or out-of-sync poll display. Only the poll creator or a
// member with Manage Messages may use it.
// 2.0.2: refresh re-evaluates the poll kind from the current stored
// options before rendering (syncPollKind) — a pre-2.0.1 button poll whose
// options use timestamp markdown switches to reactions here, instead of
// staying buttons forever. Ended polls never switch kinds.
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../../utils/embeds');
const { renderPollMessage, syncPollKind } = require('../../utils/polls');
const { resolveManagedPoll } = require('../../utils/pollManage');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('poll-refresh')
    .setDescription('Re-render a poll message from the database (fixes a stale display).')
    .addStringOption((o) => o.setName('message').setDescription('Poll message ID or link').setRequired(true))
    .setDMPermission(false),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ embeds: [errorEmbed('Server only', 'Polls only work in a server.')], ephemeral });
    const { poll, error } = await resolveManagedPoll(interaction);
    if (error) return interaction.reply({ embeds: [error], ephemeral });
    // Re-evaluate the kind from the current options first (2.0.2) — a
    // pre-2.0.1 button poll with timestamps becomes a reaction poll here,
    // and a reaction poll with no timestamps becomes a button poll. Ended
    // polls never switch kinds (syncPollKind guards that).
    const switched = await syncPollKind(poll);
    const ok = await renderPollMessage(interaction.client, poll);
    if (!ok) return interaction.reply({ embeds: [errorEmbed('Refresh failed', 'I could not find or edit that poll message — it may have been deleted.')], ephemeral });
    const note = switched ? (poll.buttons ? ' The poll now votes by buttons (no timestamps left in the options).' : ' The poll now votes by reactions (an option uses timestamp markdown).') : '';
    return interaction.reply({ embeds: [successEmbed('Poll refreshed', `**${poll.question}** was re-rendered from the saved votes.${note}`)], ephemeral });
  },
};
