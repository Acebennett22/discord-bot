const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { moveFromBank, getBalance } = require('../../utils/economy');
const { getPremiumSettings } = require('../../utils/premiumSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('withdraw')
    .setDescription('Move coins from the bank into your wallet.')
    .addIntegerOption((o) => o.setName('amount').setDescription('How many coins (leave empty for all)').setMinValue(1)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Economy only works in a server.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Economy offline', 'The database is not connected right now.')] });
    let amount = interaction.options.getInteger('amount');
    if (!amount) {
      const bal = await getBalance(interaction.guildId, interaction.user.id);
      amount = bal.bank;
    }
    if (!amount || amount <= 0) return interaction.reply({ephemeral, embeds: [errorEmbed('Nothing to withdraw', 'Your bank balance is empty.')] });
    const settings = await getPremiumSettings(interaction.guildId);
    const emoji = settings.economyCurrencyEmoji || '🪙';
    const name = settings.economyCurrencyName || 'coins';
    const result = await moveFromBank(interaction.guildId, interaction.user.id, amount);
    if (!result.ok) return interaction.reply({ephemeral, embeds: [errorEmbed('Withdrawal failed', result.error)] });
    return interaction.reply({ephemeral, embeds: [successEmbed('Withdrawn', `🏦 You withdrew ${emoji} **${amount} ${name}** from the bank.`)] });
  },
};
