const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { setGuildSettings } = require('../../utils/guildSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('suggestions-setup')
    .setDescription('Admin only: set the channel suggestions are posted to.')
    .addChannelOption((o) => o.setName('channel').setDescription('Suggestions channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Admin only', 'You need the Manage Server permission.')] });
    }
    const channel = interaction.options.getChannel('channel');
    const { saved } = await setGuildSettings(interaction.guildId, { suggestionChannelId: channel.id });
    const note = saved ? '' : '\n⚠️ MySQL is not connected — this is only kept in memory for this run.';
    return interaction.reply({ephemeral, embeds: [successEmbed('Suggestions channel set', `Members can now submit ideas with /suggest server — they'll be posted in ${channel} with 👍/👎 voting. Bot feature ideas (/suggest feature and the dashboard Suggest a feature page) post here too — they fan out to every server with a suggestions channel.${note}`)] });
  },
};
