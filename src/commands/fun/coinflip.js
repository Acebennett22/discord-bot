const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('coinflip').setDescription('Flip a coin.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const result = Math.random() < 0.5 ? 'Heads' : 'Tails';
    return interaction.reply({ephemeral,  embeds: [infoEmbed('🪙 Coin flip', `The coin landed on **${result}**!`)] });
  },
};
