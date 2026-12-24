const { SlashCommandBuilder } = require('discord.js');
const { getQueue } = require('../../utils/musicQueue');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('queue').setDescription('Show the current music queue.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const queue = getQueue(interaction.guildId);
    if (!queue || (!queue.playing && !queue.queue.length)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Queue is empty', 'Nothing is playing. Use /music play to add a song.')] });
    }
    const lines = [];
    if (queue.playing) lines.push(`▶️ **Now playing:** ${queue.playing.title}`);
    queue.queue.slice(0, 10).forEach((t, i) => lines.push(`**${i + 1}.** ${t.title}`));
    if (queue.queue.length > 10) lines.push(`…and ${queue.queue.length - 10} more.`);
    return interaction.reply({ephemeral,  embeds: [infoEmbed('Music queue', lines.join('\n'))] });
  },
};
