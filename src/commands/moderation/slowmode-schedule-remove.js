const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const slowmode = require('../../utils/slowmode');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('slowmode-schedule-remove')
    .setDescription('Admin: remove a channel slowmode schedule.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Slowmode schedules need MySQL.')] });
    if (!interaction.memberPermissions?.has('ManageChannels')) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Admin only', 'You need Manage Channels to use slowmode settings.')] });
    }
    const channel = interaction.options.getChannel('channel');
    await slowmode.removeSchedule(interaction.guildId, channel.id);
    return interaction.reply({ephemeral, embeds: [successEmbed('Schedule removed', `Slowmode schedule removed for <#${channel.id}>. The current slowmode stays as-is until changed.`)] });
  },
};
