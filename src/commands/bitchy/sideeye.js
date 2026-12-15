const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { SIDEEYES, pick } = require('../../utils/bitchyContent');
module.exports = {
  data: new SlashCommandBuilder().setName('sideeye').setDescription('Give someone the side-eye.')
    .addUserOption((o) => o.setName('user').setDescription('Who earns it').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return revealReply(interaction, { intro: { title: '👀 Side-eye loading…', text: '💅 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('👀 Side-eye', `${interaction.user} ${pick(SIDEEYES).replaceAll('{t}', `${target}`)}`).setColor(0xe91e63), gif: 'stare', color: 0xe91e63 });
  },
};
