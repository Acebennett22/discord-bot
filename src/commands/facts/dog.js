const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { getJson } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('dog').setDescription('Random dog picture.'),
  async execute(interaction) {
    await interaction.deferReply().catch(() => {});
    const data = await getJson('https://dog.ceo/api/breeds/image/random');
    if (!data?.message) return interaction.editReply({ embeds: [errorEmbed('Unavailable', 'No dogs right now.')] });
    return revealReply(interaction, { intro: { title: '🐶 Summoning a dog…', text: '🐾 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🐶 Dog', '🐶').setImage(data.message) });
  },
};
