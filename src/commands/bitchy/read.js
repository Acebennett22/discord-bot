const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { READS, pick } = require('../../utils/bitchyContent');
module.exports = {
  data: new SlashCommandBuilder().setName('read').setDescription('Read someone for filth (playfully).')
    .addUserOption((o) => o.setName('user').setDescription('Who to read').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return interaction.reply({ embeds: [infoEmbed('📖 Read', `${target}: ${pick(READS)}`).setColor(0xe91e63)] });
  },
};
