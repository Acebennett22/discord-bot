const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { PLOTS, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('plot').setDescription('Reveal a diabolical scheme.'),
  async execute(interaction) {
    return revealReply(interaction, { intro: { title: '🗺️ Scheming…', text: '🧠 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🗺️ Evil plot', `${interaction.user}'s master plan: ${pick(PLOTS)}`).setColor(0x6a1b9a), gif: 'smug', color: 0x6a1b9a });
  },
};
