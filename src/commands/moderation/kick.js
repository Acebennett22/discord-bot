const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a member from the server.')
    .addUserOption((o) => o.setName('user').setDescription('Member to kick').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason for the kick'))
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason') || 'No reason given';
    const member = interaction.guild.members.cache.get(user.id) || await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return interaction.reply({ephemeral, embeds: [errorEmbed('Kick failed', 'That user is not in this server.')] });
    if (!member.kickable) return interaction.reply({ephemeral, embeds: [errorEmbed('Kick failed', 'I cannot kick that member — check my role position and permissions.')] });
    if (member.id === interaction.user.id) return interaction.reply({ephemeral, embeds: [errorEmbed('Kick failed', 'You cannot kick yourself.')] });
    // Role hierarchy (H-11): kickable only tests the bot's own position —
    // a lower mod must not be able to kick someone above them. Same check
    // as /tempban; the guild owner is exempt.
    if (interaction.user.id !== interaction.guild.ownerId
      && member.roles.highest.position >= interaction.member.roles.highest.position) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Kick failed', 'That member has a higher or equal top role than you.')] });
    }
    await member.kick(reason);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Member kicked', `**${user.tag}** was kicked.\nReason: ${reason}`)] });
  },
};
