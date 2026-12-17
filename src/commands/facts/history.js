const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { getJson } = require('../../utils/factsApi');
module.exports = {
  data: new SlashCommandBuilder().setName('history').setDescription('On this day in history.')
    .addIntegerOption((o) => o.setName('month').setDescription('Month 1-12').setMinValue(1).setMaxValue(12))
    .addIntegerOption((o) => o.setName('day').setDescription('Day 1-31').setMinValue(1).setMaxValue(31)),
  async execute(interaction) {
    const now = new Date();
    const month = interaction.options.getInteger('month') || now.getMonth() + 1;
    const day = interaction.options.getInteger('day') || now.getDate();
    await interaction.deferReply().catch(() => {});
    const data = await getJson(`https://history.muffinlabs.com/date/${month}/${day}`);
    const events = data?.data?.Events;
    if (!events?.length) return interaction.editReply({ embeds: [errorEmbed('History unavailable', 'Could not fetch history right now.')] });
    const picks = [...events].sort(() => Math.random() - 0.5).slice(0, 5)
      .sort((a, b) => Number(a.year) - Number(b.year));
    return revealReply(interaction, { intro: { title: '📚 Dusting off the archives…', text: '🕰️ ▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed(`📚 On this day — ${data.date}`, picks.map((e) => `**${e.year}** — ${e.text}`).join('\n\n').slice(0, 4000)) });
  },
};
