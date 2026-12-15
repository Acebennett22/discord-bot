const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { HEXES, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('hex').setDescription('Hex someone with minor misfortune.')
    .addUserOption((o) => o.setName('user').setDescription('Who to hex').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return interaction.reply({ embeds: [infoEmbed('🪄 Hex', `${interaction.user} ${pick(HEXES).replaceAll('{t}', `${target}`)}.`).setColor(0x6a1b9a)] });
  },
};
