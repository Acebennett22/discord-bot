const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { animateReply, revealReply, fetchGif } = require('../../utils/animate');
const { isOwner } = require('../../utils/ownerCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('reputation').setDescription('Give and view reputation points.')
    .addSubcommand((s) => s.setName('give').setDescription('Give +1 rep (once per day)')
      .addUserOption((o) => o.setName('user').setDescription('Who deserves it').setRequired(true)))
    .addSubcommand((s) => s.setName('view').setDescription('View rep')
      .addUserOption((o) => o.setName('user').setDescription('Member (default you)')))
    .addSubcommand((s) => s.setName('leaderboard').setDescription('Top reputation')),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ ephemeral, embeds: [errorEmbed('No database', 'Reputation needs MySQL configured.')] });
    const sub = interaction.options.getSubcommand();
    if (sub === 'give') {
      const target = interaction.options.getUser('user');
      if (target.id === interaction.user.id || target.bot) return interaction.reply({ ephemeral, embeds: [errorEmbed('Nope', 'Give rep to another human.')] });
      const mine = await db.query('SELECT last_given_at FROM reputation WHERE guild_id = ? AND user_id = ?', [interaction.guildId, interaction.user.id]).catch(() => []);
      const last = mine?.[0]?.last_given_at ? new Date(mine[0].last_given_at).getTime() : 0;
      if (Date.now() - last < 24 * 3600 * 1000 && !isOwner(interaction.user.id)) { // owner override (2.2.29)
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Cooldown', `You can give rep again <t:${Math.floor((last + 24 * 3600 * 1000) / 1000)}:R>.`)] });
      }
      await db.query('INSERT INTO reputation (guild_id, user_id, points, last_given_at) VALUES (?, ?, 0, NOW()) ON DUPLICATE KEY UPDATE last_given_at = NOW()', [interaction.guildId, interaction.user.id]);
      await db.query('INSERT INTO reputation (guild_id, user_id, points) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE points = points + 1', [interaction.guildId, target.id]);
      const repEmbed = successEmbed('⭐ Reputation', `${interaction.user} gave +1 rep to ${target}!`);
      await interaction.deferReply().catch(() => {}); const repUrl = await fetchGif('happy');
      if (repUrl) repEmbed.setImage(repUrl);
      return animateReply(interaction, [
        infoEmbed('✨', '⭐ charging… ▰▰▱▱▱▱▱▱▱▱'),
        infoEmbed('✨⭐✨', '🌟 sparkle incoming…'),
        repEmbed,
      ]);
    }
    if (sub === 'view') {
      const target = interaction.options.getUser('user') || interaction.user;
      const rows = await db.query('SELECT points FROM reputation WHERE guild_id = ? AND user_id = ?', [interaction.guildId, target.id]).catch(() => []);
      return revealReply(interaction, { intro: { title: '⭐ Counting stars…', text: '✨ ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('⭐ Reputation', `${target} has **${rows?.[0]?.points || 0}** rep.`), gif: 'happy' });
    }
    const rows = await db.query('SELECT user_id, points FROM reputation WHERE guild_id = ? ORDER BY points DESC LIMIT 10', [interaction.guildId]).catch(() => []);
    const lines = (rows || []).filter((r) => r.points > 0).map((r, i) => `${i + 1}. <@${r.user_id}> — **${r.points}**`);
    return revealReply(interaction, { intro: { title: '⭐ Counting stars…', text: '✨ ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('⭐ Reputation leaderboard', lines.join('\n') || 'No rep given yet.'), gif: 'clap' });
  },
};
