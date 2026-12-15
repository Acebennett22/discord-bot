const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { SHADE, pick } = require('../../utils/bitchyContent');
module.exports = {
  data: new SlashCommandBuilder().setName('shade').setDescription('Throw some shade.')
    .addUserOption((o) => o.setName('user').setDescription('Who gets the shade').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return interaction.reply({ embeds: [infoEmbed('💅 Shade', `${target}, ${pick(SHADE)}`).setColor(0xe91e63)] });
  },
};
