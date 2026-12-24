const { SlashCommandBuilder } = require('discord.js');
const { errorEmbed, infoEmbed } = require('../../utils/embeds');
const { getStreakLeaderboard } = require('../../utils/streaks');
const db = require('../../utils/database');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('streak-leaderboard')
    .setDescription('Top 10 daily streaks in this server.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Streaks need MySQL.')] });
    const rows = await getStreakLeaderboard(interaction.guildId, 10);
    if (!rows.length) return interaction.reply({ephemeral, embeds: [infoEmbed('Streak leaderboard', 'Nobody has a daily streak yet — claim /economy daily to start one!')] });
    const lines = await Promise.all(rows.map(async (r, i) => {
      const member = await interaction.guild.members.fetch(r.user_id).catch(() => null);
      return `**${i + 1}.** ${member ? member.user.tag : `<@${r.user_id}>`} — 🔥 ${r.daily_streak} days (best ${r.best_streak})`;
    }));
    return interaction.reply({ephemeral, embeds: [infoEmbed('🔥 Daily Streak Leaderboard', lines.join('\n'))] });
  },
};
