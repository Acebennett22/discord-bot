const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { getJson } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('inspace').setDescription('Who is in space right now?'),
  async execute(interaction) {
    await interaction.deferReply().catch(() => {});
    const data = await getJson('http://api.open-notify.org/astros.json');
    if (!data?.people?.length) return interaction.editReply({ embeds: [errorEmbed('Unavailable', 'Could not fetch astronaut list right now.')] });
    const byCraft = {};
    for (const p of data.people) (byCraft[p.craft] ||= []).push(p.name);
    const fields = Object.entries(byCraft).map(([craft, names]) => ({ name: `🚀 ${craft} (${names.length})`, value: names.join(', ').slice(0, 1024) }));
    return revealReply(interaction, { intro: { title: '🚀 Scanning orbit…', text: '🛰️ ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed(`👨‍🚀 ${data.number || data.people.length} people in space`, '👨‍🚀', fields) });
  },
};
