// /poll-refresh (2.0.1): re-render a poll message from the stored
// database row — the embed with the current tally, plus the current buttons
// (fresh counts) for button polls, or the reactions for reaction polls.
// Fixes a stale or out-of-sync poll display. Only the poll creator or a
// member with Manage Messages may use it.
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../../utils/embeds');
const { renderPollMessage } = require('../../utils/polls');
const { resolveManagedPoll } = require('../../utils/pollManage');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('poll-refresh')
    .setDescription('Re-render a poll message from the database (fixes a stale display).')
    .addStringOption((o) => o.setName('message').setDescription('Poll message ID or link').setRequired(true))
    .setDMPermission(false),
  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ embeds: [errorEmbed('Server only', 'Polls only work in a server.')], flags: MessageFlags.Ephemeral });
    const { poll, error } = await resolveManagedPoll(interaction);
    if (error) return interaction.reply({ embeds: [error], flags: MessageFlags.Ephemeral });
    const ok = await renderPollMessage(interaction.client, poll);
    if (!ok) return interaction.reply({ embeds: [errorEmbed('Refresh failed', 'I could not find or edit that poll message — it may have been deleted.')], flags: MessageFlags.Ephemeral });
    return interaction.reply({ embeds: [successEmbed('Poll refreshed', `**${poll.question}** was re-rendered from the saved votes.`)], flags: MessageFlags.Ephemeral });
  },
};
