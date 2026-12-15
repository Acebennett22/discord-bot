// Factory for /kinky action commands (2.2.10): NSFW-channel gate,
// opt-out check, GIF with text fallback, public reply, ephemeral errors.
const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('./embeds');
const { ACTIONS, SELF_LINES, pick } = require('./kinkyContent');
const { isOptedOut } = require('./kinkyOptout');
const { fetchGif, animateReply } = require('./animate');
const { scheduleNsfwDelete } = require('./nsfwAutoDelete');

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
      const gifPromise = fetchGif(action.gif);
      const self = target.id === interaction.user.id;
      const line = self && Math.random() < 0.5
        ? pick(SELF_LINES)
        : pick(action.lines).replaceAll('{a}', `${interaction.user}`).replaceAll('{t}', self ? 'themselves' : `${target}`);
      const embed = infoEmbed(`${action.emoji} ${name}`, line).setColor(0xd6336c);
      const intro = infoEmbed(`${action.emoji} ${name}…`, '🔥 ▰▰▰▱▱▱▱▱▱▱').setColor(0xd6336c);
      const url = await gifPromise;
      if (url) embed.setImage(url);
      await animateReply(interaction, [intro, embed]);
      await scheduleNsfwDelete(interaction);
      return undefined;
    },
  };
}
module.exports = { kinkyCommand };
