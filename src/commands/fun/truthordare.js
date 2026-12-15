const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { TRUTHS, DARES, pick } = require('../../utils/funContent');
const { revealReply } = require('../../utils/animate');
module.exports = {
  data: new SlashCommandBuilder().setName('truthordare').setDescription('Get a truth or dare prompt.')
    .addStringOption((o) => o.setName('type').setDescription('Truth, dare, or random').addChoices(
      { name: 'Truth', value: 'truth' }, { name: 'Dare', value: 'dare' }, { name: 'Random', value: 'random' }))
    .addUserOption((o) => o.setName('user').setDescription('Who is being challenged')),
  async execute(interaction) {
    let type = interaction.options.getString('type') || 'random';
    if (type === 'random') type = Math.random() < 0.5 ? 'truth' : 'dare';
    const target = interaction.options.getUser('user') || interaction.user;
    const prompt = type === 'truth' ? pick(TRUTHS) : pick(DARES);
    return revealReply(interaction, { intro: { title: '🎲 Spinning…', text: '🤔 😈 🤔 😈 ▰▰▰▰▱▱▱▱▱▱' }, embed: infoEmbed(type === 'truth' ? '🤔 Truth' : '😈 Dare', `${target}: ${prompt}`).setColor(type === 'truth' ? 0x5865f2 : 0xed4245), gif: type === 'truth' ? 'think' : 'smug' });
  },
};
