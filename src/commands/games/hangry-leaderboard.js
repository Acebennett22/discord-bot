const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { revealReply } = require('../../utils/animate');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('hangry-leaderboard').setDescription('Hangry Games win leaderboard.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ ephemeral, embeds: [infoEmbed('🍔 Hangry leaderboard', 'Database is not configured, so stats are not tracked.')] });
    const rows = await db.query('SELECT user_id, wins, games FROM hangry_stats WHERE guild_id = ? ORDER BY wins DESC LIMIT 10', [interaction.guildId]).catch(() => []);
    const lines = (rows || []).map((r, i) => `${i + 1}. <@${r.user_id}> — **${r.wins}** wins / ${r.games} games`);
    return revealReply(interaction, { intro: { title: '🍔 Counting burgers…', text: '▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🍔 Hangry leaderboard', lines.join('\n') || 'No games yet — run `/games hangrygames`!'), gif: 'clap' });
  },
};
