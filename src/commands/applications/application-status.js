const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('application-status').setDescription('See the status of your own applications.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Applications are stored in MySQL.')] });
    const rows = await db.query(
      `SELECT a.*, f.name AS form_name FROM applications a JOIN application_forms f ON f.id = a.form_id
       WHERE a.guild_id = ? AND a.user_id = ? ORDER BY a.id DESC LIMIT 10`,
      [interaction.guildId, interaction.user.id]) || [];
    if (!rows.length) return interaction.reply({ephemeral, embeds: [infoEmbed('Your applications', 'You have not submitted any applications in this server yet. Use /application apply.')] });
    const icon = { pending: '⏳', accepted: '✅', denied: '❌' };
    return interaction.reply({ephemeral, embeds: [infoEmbed('Your applications', rows.map((r) =>
      `${icon[r.status] || ''} **#${r.id} — ${r.form_name}** — ${r.status}${r.review_note ? `\nNote: ${r.review_note}` : ''}`).join('\n\n'))] });
  },
};
