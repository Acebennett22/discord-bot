// 50+ GIF interactions via free no-key nekos.best (like /fun hug).
const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { INTERACTIONS } = require('../../utils/funContent');
module.exports = {
  data: new SlashCommandBuilder().setName('interact').setDescription('GIF interaction with a member (pat, poke, dance, ...).')
    .addStringOption((o) => o.setName('action').setDescription('What to do').setRequired(true).setAutocomplete(true))
    .addUserOption((o) => o.setName('user').setDescription('Who to interact with').setRequired(true)),
  async autocomplete(interaction) {
    const focused = interaction.options.getFocused().toLowerCase();
    const choices = INTERACTIONS.filter((a) => a.includes(focused)).slice(0, 25)
      .map((a) => ({ name: a, value: a }));
    return interaction.respond(choices).catch(() => {});
  },
  async execute(interaction) {
    const action = interaction.options.getString('action').toLowerCase();
    const target = interaction.options.getUser('user');
    if (!INTERACTIONS.includes(action)) {
      return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Unknown action', `Pick one of: ${INTERACTIONS.slice(0, 20).join(', ')}, ...`)] });
    }
    let url = null;
    try {
      const res = await fetch(`https://nekos.best/api/v2/${action}`, { signal: AbortSignal.timeout(8000) });
      if (res.ok) url = (await res.json())?.results?.[0]?.url || null;
    } catch { /* handled below */ }
    if (!url) return interaction.reply({ ephemeral: true, embeds: [errorEmbed('GIF service unavailable', 'Could not fetch a GIF right now — try again in a bit.')] });
    return interaction.reply({ embeds: [infoEmbed(`✨ ${action}`, `${interaction.user} → ${target}`).setImage(url)] });
  },
};
