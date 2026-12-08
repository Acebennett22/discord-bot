const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { resetCount } = require('../../utils/counting');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('counting-reset')
    .setDescription('Admin only: reset the counting game back to 0.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await resetCount(interaction.guildId))) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Counting needs MySQL.')] });
    }
    return interaction.reply({ephemeral, embeds: [successEmbed('Counting reset', 'The count is back to **0** — next number is 1.')] });
  },
};
