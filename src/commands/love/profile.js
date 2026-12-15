const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { animateReply } = require('../../utils/animate');
module.exports = {
  data: new SlashCommandBuilder().setName('profile').setDescription('Fun profile: marriage, rep, game wins, badges.')
    .addUserOption((o) => o.setName('user').setDescription('Member (default you)')),
  async execute(interaction) {
    const target = interaction.options.getUser('user') || interaction.user;
    const fields = [];
    const badges = [];
    if (db.isEnabled()) {
      const marriage = (await db.query("SELECT * FROM marriages WHERE guild_id = ? AND status = 'married' AND (user_id = ? OR partner_id = ?) LIMIT 1", [interaction.guildId, target.id, target.id]).catch(() => []))?.[0];
      const partner = marriage ? (marriage.user_id === target.id ? marriage.partner_id : marriage.user_id) : null;
      fields.push({ name: '💍 Marriage', value: partner ? `<@${partner}>` : 'Single', inline: true });
      if (partner) badges.push('💒 Married');
      const rep = (await db.query('SELECT points FROM reputation WHERE guild_id = ? AND user_id = ?', [interaction.guildId, target.id]).catch(() => []))?.[0]?.points || 0;
      fields.push({ name: '⭐ Reputation', value: String(rep), inline: true });
      if (rep >= 10) badges.push('⭐ Respected');
      if (rep >= 50) badges.push('🌟 Beloved');
      const hangry = (await db.query('SELECT wins, games FROM hangry_stats WHERE guild_id = ? AND user_id = ?', [interaction.guildId, target.id]).catch(() => []))?.[0];
      fields.push({ name: '🍔 Hangry wins', value: `${hangry?.wins || 0} / ${hangry?.games || 0} games`, inline: true });
      if ((hangry?.wins || 0) >= 1) badges.push('🍔 Burger Champion');
      if ((hangry?.wins || 0) >= 10) badges.push('👑 Hangry Legend');
      const guess = (await db.query('SELECT wins FROM guess_stats WHERE guild_id = ? AND user_id = ?', [interaction.guildId, target.id]).catch(() => []))?.[0]?.wins || 0;
      fields.push({ name: '🔢 Guess wins', value: String(guess), inline: true });
      if (guess >= 5) badges.push('🔢 Mind Reader');
    }
    fields.push({ name: '🏅 Badges', value: badges.join(' • ') || 'None yet — play some games!' });
    return animateReply(interaction, [
      infoEmbed(`👤 ${target.username}'s profile`, '🏅 Polishing badges… ▰▰▰▱▱▱▱▱▱▱').setThumbnail(target.displayAvatarURL()),
      infoEmbed(`👤 ${target.username}'s profile`, null, fields).setThumbnail(target.displayAvatarURL()),
    ]);
  },
};
