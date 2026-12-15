const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { SIDEEYES, pick } = require('../../utils/bitchyContent');
module.exports = {
  data: new SlashCommandBuilder().setName('sideeye').setDescription('Give someone the side-eye.')
    .addUserOption((o) => o.setName('user').setDescription('Who earns it').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return interaction.reply({ embeds: [infoEmbed('👀 Side-eye', `${interaction.user} ${pick(SIDEEYES).replaceAll('{t}', `${target}`)}`).setColor(0xe91e63)] });
  },
};
