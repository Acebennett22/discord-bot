const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { getJson } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('dog').setDescription('Random dog picture.'),
  async execute(interaction) {
    const data = await getJson('https://dog.ceo/api/breeds/image/random');
    if (!data?.message) return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Unavailable', 'No dogs right now.')] });
    return revealReply(interaction, { intro: { title: '🐶 Summoning a dog…', text: '🐾 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🐶 Dog', '🐶').setImage(data.message) });
  },
};
