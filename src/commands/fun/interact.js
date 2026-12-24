// 50+ GIF interactions via free no-key nekos.best (like /fun hug).
const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { INTERACTIONS } = require('../../utils/funContent');
const { fetchGif, animateReply } = require('../../utils/animate');
const { ephemeralReplies } = require('../../utils/ephemeral');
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
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const action = interaction.options.getString('action').toLowerCase();
    const target = interaction.options.getUser('user');
    if (!INTERACTIONS.includes(action)) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Unknown action', `Pick one of: ${INTERACTIONS.slice(0, 20).join(', ')}, ...`)] });
    }
    await interaction.deferReply().catch(() => {});
    const gifPromise = fetchGif(action);
    const intro = infoEmbed(`✨ ${action}…`, `${interaction.user} → ${target}\n▰▰▰▱▱▱▱▱▱▱`);
    const url = await gifPromise;
    if (!url) return interaction.editReply({ embeds: [errorEmbed('GIF service unavailable', 'Could not fetch a GIF right now — try again in a bit.')] });
    return animateReply(interaction, [intro, infoEmbed(`✨ ${action}`, `${interaction.user} → ${target}`).setImage(url)]);
  },
};
