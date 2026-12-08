const { SlashCommandBuilder } = require('discord.js');
const { getQueue, clearQueue } = require('../../utils/musicQueue');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { requireDJ } = require('../../utils/djCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('queue-clear').setDescription('Clear all upcoming songs from the queue (current song keeps playing).'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireDJ(interaction, 'queue-clear'))) return;
    const queue = getQueue(interaction.guildId);
    if (!queue || (queue.queue.length === 0 && !queue.playing)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Queue is empty', 'There is nothing in the queue to clear.')] });
    }
    const cleared = clearQueue(interaction.guildId);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Queue cleared', `🧹 Removed **${cleared}** upcoming song${cleared === 1 ? '' : 's'} from the queue. The current song keeps playing.`)] });
  },
};
