const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { getJson } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('iss').setDescription('Current position of the International Space Station.'),
  async execute(interaction) {
    await interaction.deferReply().catch(() => {});
    const data = await getJson('http://api.open-notify.org/iss-now.json');
    const pos = data?.iss_position;
    if (!pos) return interaction.editReply({ embeds: [errorEmbed('ISS unavailable', 'Could not fetch ISS position right now.')] });
    return revealReply(interaction, { intro: { title: '🛰️ Tracking the ISS…', text: '📡 ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('🛰️ ISS position', `Latitude **${pos.latitude}**, longitude **${pos.longitude}**\n[View on map](https://www.openstreetmap.org/?mlat=${pos.latitude}&mlon=${pos.longitude}#map=3/${pos.latitude}/${pos.longitude})`) });
  },
};
