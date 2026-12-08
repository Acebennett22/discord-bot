const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { invalidateFaqs } = require('../../utils/faq');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('faq-remove')
    .setDescription('Admin only: remove an FAQ auto-response.')
    .addStringOption((o) => o.setName('trigger').setDescription('Trigger phrase to remove').setRequired(true).setMaxLength(100))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'FAQ responses only work in a server.')] });
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Admin only', 'You need the Manage Server permission to remove FAQ responses.')] });
    }
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database offline', 'The database is not connected right now.')] });
    const trigger = interaction.options.getString('trigger').trim();
    const result = await db.query('DELETE FROM faq_responses WHERE guild_id = ? AND trigger_phrase = ?', [interaction.guildId, trigger]);
    if (!result || result.affectedRows === 0) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Not found', `There is no FAQ response with the trigger **${trigger}** in this server.`)] });
    }
    invalidateFaqs(interaction.guildId);
    return interaction.reply({ephemeral, embeds: [successEmbed('FAQ removed', `**${trigger}** will no longer trigger an auto-response.`)] });
  },
};
