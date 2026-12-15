const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { PLOTS, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('plot').setDescription('Reveal a diabolical scheme.'),
  async execute(interaction) {
    return interaction.reply({ embeds: [infoEmbed('🗺️ Evil plot', `${interaction.user}'s master plan: ${pick(PLOTS)}`).setColor(0x6a1b9a)] });
  },
};
