const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { SACRIFICES, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('sacrifice').setDescription('Make a dark offering (harmless, mostly).'),
  async execute(interaction) {
    return interaction.reply({ embeds: [infoEmbed('🕯️ Sacrifice', `${interaction.user} ${pick(SACRIFICES)}`).setColor(0x6a1b9a)] });
  },
};
