const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('afk-remove')
    .setDescription('Clear your AFK status.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'AFK only works in a server.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database offline', 'The database is not connected right now.')] });
    const result = await db.query('DELETE FROM afk_users WHERE guild_id = ? AND user_id = ?', [interaction.guildId, interaction.user.id]);
    try {
      const nick = interaction.member.nickname;
      if (nick?.startsWith('[AFK] ')) await interaction.member.setNickname(nick.replace(/^\[AFK\] /, '').slice(0, 32) || null);
    } catch {}
    if (!result || result.affectedRows === 0) {
      return interaction.reply({ephemeral, embeds: [successEmbed('Not AFK', 'You weren\'t marked AFK.')] });
    }
    return interaction.reply({ephemeral, embeds: [successEmbed('Welcome back', 'Your AFK status has been cleared.')] });
  },
};
