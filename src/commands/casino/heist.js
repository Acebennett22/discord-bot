const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const heist = require('../../utils/heist');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('heist')
    .setDescription('Start a group heist — crew up, beat the odds, split the payout.')
    .addIntegerOption((o) => o.setName('bet').setDescription('Your buy-in in coins (wallet)').setRequired(true).setMinValue(1)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Heists need MySQL.')] });
    const bet = interaction.options.getInteger('bet');
    const result = await heist.startHeist(interaction, bet);
    if (!result.ok) return interaction.reply({ephemeral, embeds: [errorEmbed('Could not start heist', result.error)] });
    return interaction.reply({ephemeral, embeds: [successEmbed('Heist started!', `💰 Your heist lobby is posted in <#${interaction.channelId}> — the crew has 60 seconds to join.`)] });
  },
};
