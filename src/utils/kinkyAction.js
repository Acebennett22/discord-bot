// Factory for /kinky action commands (2.2.10): NSFW-channel gate,
// opt-out check, GIF with text fallback, public reply, ephemeral errors.
const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('./embeds');
const { ACTIONS, SELF_LINES, pick } = require('./kinkyContent');
const { isOptedOut } = require('./kinkyOptout');

function kinkyCommand(name, description, { targetRequired = true } = {}) {
  const action = ACTIONS[name];
  return {
    data: new SlashCommandBuilder().setName(name).setDescription(description)
      .addUserOption((o) => o.setName('user').setDescription('Who (adults only, consent matters)').setRequired(targetRequired)),
    async execute(interaction) {
      if (!interaction.channel?.nsfw) {
        return interaction.reply({ ephemeral: true, embeds: [errorEmbed('NSFW channel only', '🔞 `/kinky` commands only work in age-restricted (NSFW) channels. Adults only.')] });
      }
      const target = interaction.options.getUser('user') || interaction.user;
      if (target.bot) {
        return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Nice try', 'Bots are off-limits. Pick a consenting adult human.')] });
      }
      if (target.id !== interaction.user.id && await isOptedOut(interaction.guildId, target.id)) {
        return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Opted out', `${target} has opted out of /kinky commands. Consent is not optional.`)] });
      }
      let url = null;
      try {
        const res = await fetch(`https://nekos.best/api/v2/${action.gif}`, { signal: AbortSignal.timeout(8000) });
        if (res.ok) url = (await res.json())?.results?.[0]?.url || null;
      } catch { /* text fallback below */ }
      const self = target.id === interaction.user.id;
      const line = self && Math.random() < 0.5
        ? pick(SELF_LINES)
        : pick(action.lines).replaceAll('{a}', `${interaction.user}`).replaceAll('{t}', self ? 'themselves' : `${target}`);
      const embed = infoEmbed(`${action.emoji} ${name}`, line).setColor(0xd6336c);
      if (url) embed.setImage(url);
      return interaction.reply({ embeds: [embed] });
    },
  };
}
module.exports = { kinkyCommand };
