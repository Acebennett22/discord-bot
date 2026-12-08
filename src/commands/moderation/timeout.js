const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Timeout (mute) a member for a number of minutes.')
    .addUserOption((o) => o.setName('user').setDescription('Member to timeout').setRequired(true))
    .addIntegerOption((o) => o.setName('minutes').setDescription('Timeout length in minutes (1-40320)').setRequired(true).setMinValue(1).setMaxValue(40320))
    .addStringOption((o) => o.setName('reason').setDescription('Reason for the timeout'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const user = interaction.options.getUser('user');
    const minutes = interaction.options.getInteger('minutes');
    const reason = interaction.options.getString('reason') || 'No reason given';
    const member = interaction.guild.members.cache.get(user.id) || await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return interaction.reply({ephemeral, embeds: [errorEmbed('Timeout failed', 'That user is not in this server.')] });
    if (!member.moderatable) return interaction.reply({ephemeral, embeds: [errorEmbed('Timeout failed', 'I cannot timeout that member — check my role position and permissions.')] });
    // Self-check (L-15): ban/kick/tempban all refuse self-action.
    if (user.id === interaction.user.id) return interaction.reply({ephemeral, embeds: [errorEmbed('Timeout failed', 'You cannot timeout yourself.')] });
    // Role hierarchy (H-11): moderatable only tests the bot's own
    // position — a lower mod must not be able to timeout someone above
    // them. Same check as /tempban; the guild owner is exempt.
    if (interaction.user.id !== interaction.guild.ownerId
      && member.roles.highest.position >= interaction.member.roles.highest.position) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Timeout failed', 'That member has a higher or equal top role than you.')] });
    }
    await member.timeout(minutes * 60_000, reason);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Member timed out', `**${user.tag}** was timed out for **${minutes} minute(s)**.\nReason: ${reason}`)] });
  },
};
