const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { LAUGHS, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('laugh').setDescription('Unleash your evil laugh.'),
  async execute(interaction) {
    return revealReply(interaction, { intro: { title: '😈 Inhaling…', text: 'Mwahaha loading ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('😈 Evil laugh', `${interaction.user}: ${pick(LAUGHS)}`).setColor(0x6a1b9a), gif: 'laugh', color: 0x6a1b9a });
  },
};
