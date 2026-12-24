const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a member from the server.')
    .addUserOption((o) => o.setName('user').setDescription('Member to ban').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason for the ban'))
    .addIntegerOption((o) => o.setName('delete_days').setDescription('Days of messages to delete (0-7)').setMinValue(0).setMaxValue(7))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason') || 'No reason given';
    const deleteDays = interaction.options.getInteger('delete_days') || 0;
    const member = interaction.guild.members.cache.get(user.id) || await interaction.guild.members.fetch(user.id).catch(() => null);
    if (member && !member.bannable) return interaction.reply({ephemeral, embeds: [errorEmbed('Ban failed', 'I cannot ban that member — check my role position and permissions.')] });
    if (user.id === interaction.user.id) return interaction.reply({ephemeral, embeds: [errorEmbed('Ban failed', 'You cannot ban yourself.')] });
    // Role hierarchy (H-11): the bot's bannable check only tests the bot's
    // own position — a lower mod must not be able to ban someone above
    // them. Same check as /tempban; the guild owner is exempt.
    if (member && interaction.user.id !== interaction.guild.ownerId
      && member.roles.highest.position >= interaction.member.roles.highest.position) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Ban failed', 'That member has a higher or equal top role than you.')] });
    }
    await interaction.guild.members.ban(user.id, { reason, deleteMessageSeconds: deleteDays * 86400 });
    return interaction.reply({ephemeral,  embeds: [successEmbed('Member banned', `**${user.tag}** was banned.\nReason: ${reason}`)] });
  },
};
