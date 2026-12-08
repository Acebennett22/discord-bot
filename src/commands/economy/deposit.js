const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { moveToBank, getBalance } = require('../../utils/economy');
const { getPremiumSettings } = require('../../utils/premiumSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('deposit')
    .setDescription('Move coins from your wallet into the bank.')
    .addIntegerOption((o) => o.setName('amount').setDescription('How many coins (leave empty for all)').setMinValue(1)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Economy only works in a server.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Economy offline', 'The database is not connected right now.')] });
    let amount = interaction.options.getInteger('amount');
    if (!amount) {
      const bal = await getBalance(interaction.guildId, interaction.user.id);
      amount = bal.balance;
    }
    if (!amount || amount <= 0) return interaction.reply({ephemeral, embeds: [errorEmbed('Nothing to deposit', 'Your wallet is empty.')] });
    const settings = await getPremiumSettings(interaction.guildId);
    const emoji = settings.economyCurrencyEmoji || '🪙';
    const name = settings.economyCurrencyName || 'coins';
    const result = await moveToBank(interaction.guildId, interaction.user.id, amount);
    if (!result.ok) return interaction.reply({ephemeral, embeds: [errorEmbed('Deposit failed', result.error)] });
    return interaction.reply({ephemeral, embeds: [successEmbed('Deposited', `🏦 You deposited ${emoji} **${amount} ${name}** into the bank.`)] });
  },
};
