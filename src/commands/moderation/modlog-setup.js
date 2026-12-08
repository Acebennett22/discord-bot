const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { setPremiumSettings } = require('../../utils/premiumSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('modlog-setup')
    .setDescription('Admin only: set the channel for deleted/edited message logs.')
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post message logs in (empty = turn off)').addChannelTypes(ChannelType.GuildText))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Message logging only works in a server.')] });
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Admin only', 'You need the Manage Server permission to set the modlog channel.')] });
    }
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database offline', 'The database is not connected, so settings can\'t be saved right now.')] });
    const channel = interaction.options.getChannel('channel');
    const { saved } = await setPremiumSettings(interaction.guildId, { modlogChannelId: channel ? channel.id : '' });
    if (!saved) return interaction.reply({ephemeral, embeds: [errorEmbed('Not saved', 'Settings were kept in memory only — MySQL is not connected.')] });
    return interaction.reply({ephemeral, embeds: [successEmbed('Modlog updated', channel ? `Deleted and edited messages will be logged in ${channel}.` : 'Message logging is now off.')] });
  },
};
