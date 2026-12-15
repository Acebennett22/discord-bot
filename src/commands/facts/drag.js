const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { DRAG_QUEENS } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('drag').setDescription('Random RuPaul\'s Drag Race queen.'),
  async execute(interaction) {
    const [name, note] = DRAG_QUEENS[Math.floor(Math.random() * DRAG_QUEENS.length)];
    return interaction.reply({ embeds: [infoEmbed(`👑 ${name}`, note).setColor(0xff69b4)] });
  },
};
