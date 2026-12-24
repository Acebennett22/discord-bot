const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { getGuildSettings } = require('../../utils/guildSettings');
const { getPremiumSettings } = require('../../utils/premiumSettings');
const { lastRobAttempt, robCooldownRemaining, attemptRob } = require('../../utils/robbery');
const { formatRemaining } = require('../../utils/economy');
const { ephemeralReplies } = require('../../utils/ephemeral');
const { isOwner } = require('../../utils/ownerCheck');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rob')
    .setDescription('Try to steal coins from another member\'s wallet (35% success).')
    .addUserOption((o) => o.setName('user').setDescription('Who to rob').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Robbery only works in a server.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Economy offline', 'The database is not connected.')] });
    const settings = await getGuildSettings(interaction.guildId);
    if (settings.robberyEnabled === false && !isOwner(interaction.user.id)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Robbery is off', 'Robbery is disabled in this server.')] });
    }
    const target = interaction.options.getUser('user');
    if (target.bot) return interaction.reply({ephemeral, embeds: [errorEmbed('Nice try', 'You cannot rob a bot.')] });
    if (target.id === interaction.user.id) return interaction.reply({ephemeral, embeds: [errorEmbed('Nice try', 'You cannot rob yourself.')] });
    const last = await lastRobAttempt(interaction.guildId, interaction.user.id);
    const remaining = isOwner(interaction.user.id) ? 0 : robCooldownRemaining(last); // owner override (2.2.29)
    if (remaining > 0) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Lay low', `You're still cooling off — you can rob again in **${formatRemaining(remaining)}**.`)] });
    }
    const premium = await getPremiumSettings(interaction.guildId);
    const emoji = premium.economyCurrencyEmoji || '🪙';
    const name = premium.economyCurrencyName || 'coins';
    const result = await attemptRob(interaction.guildId, interaction.user.id, target.id);
    if (!result.ok) return interaction.reply({ephemeral, embeds: [errorEmbed('Robbery failed', result.error)] });
    if (result.success) {
      // Let the victim know (best effort — closed DMs are fine).
      await target.send({ embeds: [infoEmbed('🦹 You were robbed!', `<@${interaction.user.id}> stole ${emoji} **${result.amount} ${name}** from your wallet in **${interaction.guild.name}**. Keep coins in your bank (/economy deposit) — the bank can't be robbed.`)] }).catch(() => {});
      return interaction.reply({ephemeral, embeds: [successEmbed('Clean getaway!', `🦹 You slipped away with ${emoji} **${result.amount} ${name}** from <@${target.id}>'s wallet!`)] });
    }
    const fineText = result.fine > 0
      ? ` You were caught and paid a ${emoji} **${result.fine} ${name}** fine to <@${target.id}>.`
      : ' You were caught, but you had nothing to pay the fine with.';
    return interaction.reply({ephemeral, embeds: [errorEmbed('Caught!', `🚨 Your robbery of <@${target.id}> failed.${fineText}`)] });
  },
};
