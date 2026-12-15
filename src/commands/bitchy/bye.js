const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { BYES, pick } = require('../../utils/bitchyContent');
module.exports = {
  data: new SlashCommandBuilder().setName('bye').setDescription('Dismiss someone with style.')
    .addUserOption((o) => o.setName('user').setDescription('Who is dismissed').setRequired(false)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    const prefix = target ? `${target}. ` : '';
    return revealReply(interaction, { intro: { title: '💅 Dismissing…', text: '💅 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('💅 Bye', `${prefix}${pick(BYES)}`).setColor(0xe91e63), gif: 'wave', color: 0xe91e63 });
  },
};
