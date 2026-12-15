const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { FACTS } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('fact').setDescription('Random fun fact.'),
  async execute(interaction) {
    return interaction.reply({ embeds: [infoEmbed('🧠 Fun fact', FACTS[Math.floor(Math.random() * FACTS.length)])] });
  },
};
