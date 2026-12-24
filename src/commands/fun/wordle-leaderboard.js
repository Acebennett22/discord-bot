const { SlashCommandBuilder } = require('discord.js');
const { errorEmbed, infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const wordle = require('../../utils/wordle');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('wordle-leaderboard')
    .setDescription('Top Wordle players in this server (best streaks and wins).'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Wordle needs MySQL.')] });
    const rows = await wordle.getWordleLeaderboard(interaction.guildId, 10);
    if (!rows.length) return interaction.reply({ephemeral, embeds: [infoEmbed('🟩 Wordle leaderboard', 'Nobody has played Wordle here yet — try /fun wordle!')] });
    const lines = rows.map((r, i) => {
      const medal = ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;
      return `${medal} <@${r.user_id}> — best streak **${r.best_streak}** · **${r.wins}** win${r.wins === 1 ? '' : 's'} in ${r.games} game${r.games === 1 ? '' : 's'}`;
    });
    return interaction.reply({ephemeral, embeds: [infoEmbed('🟩 Wordle leaderboard', lines.join('\n'))] });
  },
};
