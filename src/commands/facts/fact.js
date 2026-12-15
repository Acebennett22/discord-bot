const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { FACTS } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('fact').setDescription('Random fun fact.'),
  async execute(interaction) {
    return revealReply(interaction, { intro: { title: '🧠 Thinking…', text: '💡 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🧠 Fun fact', FACTS[Math.floor(Math.random() * FACTS.length)]), gif: 'think' });
  },
};
