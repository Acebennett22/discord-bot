const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { HEXES, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('hex').setDescription('Hex someone with minor misfortune.')
    .addUserOption((o) => o.setName('user').setDescription('Who to hex').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return revealReply(interaction, { intro: { title: '🪄 Hexing…', text: '✨ ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🪄 Hex', `${interaction.user} ${pick(HEXES).replaceAll('{t}', `${target}`)}.`).setColor(0x6a1b9a), gif: 'shoot', color: 0x6a1b9a });
  },
};
