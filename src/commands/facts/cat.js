const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { getJson } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('cat').setDescription('Random cat picture.'),
  async execute(interaction) {
    const data = await getJson('https://api.thecatapi.com/v1/images/search');
    const url = data?.[0]?.url;
    if (!url) return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Unavailable', 'No cats right now.')] });
    return interaction.reply({ embeds: [infoEmbed('🐱 Cat', null).setImage(url)] });
  },
};
