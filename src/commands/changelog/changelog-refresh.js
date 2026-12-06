// /changelog-refresh (2.0.3): re-post the running version's changelog
// embed to this server's configured changelog channel, even if it was
// already posted — the refresh for when the changelog text was edited
// after the startup post. The content is parsed fresh from CHANGELOG.md
// at call time, so an edited entry posts its new text. Only members with
// Manage Server (which includes Administrators) may use it; anyone else
// gets an ephemeral denial. Guild-only.
const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { errorEmbed, successEmbed } = require('../../utils/embeds');
const { refreshChangelogForGuild } = require('../../utils/changelogPoster');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('changelog-refresh')
    .setDescription('Re-post the current version\'s changelog to the changelog channel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),
  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ embeds: [errorEmbed('Server only', 'The changelog can only be re-posted in a server.')], flags: MessageFlags.Ephemeral });
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ embeds: [errorEmbed('Not allowed', 'Only members with Manage Server can re-post the changelog.')], flags: MessageFlags.Ephemeral });
    }
    const result = await refreshChangelogForGuild(interaction.guild);
    if (result.status === 'posted') {
      const where = result.channelName ? `#${result.channelName}` : 'the changelog channel';
      return interaction.reply({ embeds: [successEmbed('Changelog re-posted', `v${result.version} was posted to ${where} again with the current changelog text.`)], flags: MessageFlags.Ephemeral });
    }
    if (result.reason === 'no-channel') {
      return interaction.reply({ embeds: [errorEmbed('No changelog channel', 'This server has no changelog channel set — pick one on the dashboard Log Channels tab first.')], flags: MessageFlags.Ephemeral });
    }
    if (result.reason === 'no-entry') {
      return interaction.reply({ embeds: [errorEmbed('No changelog entry', `There is no changelog entry for v${result.version} — nothing to re-post.`)], flags: MessageFlags.Ephemeral });
    }
    if (result.reason === 'channel-missing') {
      return interaction.reply({ embeds: [errorEmbed('Channel missing', 'The saved changelog channel no longer exists in this server — pick another one on the dashboard first.')], flags: MessageFlags.Ephemeral });
    }
    if (result.reason === 'channel-not-text') {
      return interaction.reply({ embeds: [errorEmbed('Not a text channel', 'The saved changelog channel is not a text channel — pick another one on the dashboard first.')], flags: MessageFlags.Ephemeral });
    }
    return interaction.reply({ embeds: [errorEmbed('Re-post failed', 'I could not post the changelog — check that I can see and send messages in the changelog channel and try again.')], flags: MessageFlags.Ephemeral });
  },
};
