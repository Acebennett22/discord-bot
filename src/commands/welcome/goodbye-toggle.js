const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { setGuildSettings } = require('../../utils/guildSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('goodbye-toggle')
    .setDescription('Admin only: enable or disable goodbye messages.')
    .addBooleanOption((o) => o.setName('enabled').setDescription('Turn goodbye messages on or off').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Admin only', 'You need the Manage Server permission.')] });
    }
    const enabled = interaction.options.getBoolean('enabled');
    const { settings } = await setGuildSettings(interaction.guildId, { goodbyeEnabled: enabled });
    if (!settings.goodbyeChannelId) {
      return interaction.reply({ephemeral, embeds: [successEmbed('Goodbye messages ' + (enabled ? 'enabled' : 'disabled'), 'No goodbye channel is set yet — run /welcome goodbye-setup to pick one.')] });
    }
    return interaction.reply({ephemeral, embeds: [successEmbed('Goodbye messages ' + (enabled ? 'enabled' : 'disabled'), `Goodbyes in <#${settings.goodbyeChannelId}> are now ${enabled ? '✅ on' : '❌ off'}.`)] });
  },
};
