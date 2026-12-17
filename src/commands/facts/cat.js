const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { getJson } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('cat').setDescription('Random cat picture.'),
  async execute(interaction) {
    await interaction.deferReply().catch(() => {});
    const data = await getJson('https://api.thecatapi.com/v1/images/search');
    const url = data?.[0]?.url;
    if (!url) return interaction.editReply({ embeds: [errorEmbed('Unavailable', 'No cats right now.')] });
    return revealReply(interaction, { intro: { title: '🐱 Summoning a cat…', text: '🐾 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🐱 Cat', '🐱').setImage(url) });
  },
};
