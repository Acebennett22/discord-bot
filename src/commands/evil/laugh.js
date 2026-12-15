const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { LAUGHS, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('laugh').setDescription('Unleash your evil laugh.'),
  async execute(interaction) {
    return interaction.reply({ embeds: [infoEmbed('😈 Evil laugh', `${interaction.user}: ${pick(LAUGHS)}`).setColor(0x6a1b9a)] });
  },
};
