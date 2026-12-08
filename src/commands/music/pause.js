const { SlashCommandBuilder } = require('discord.js');
const { pause, getQueue } = require('../../utils/musicQueue');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { requireDJ } = require('../../utils/djCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('pause').setDescription('Pause the current song.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireDJ(interaction, 'pause'))) return;
    const queue = getQueue(interaction.guildId);
    if (!queue || !queue.playing) return interaction.reply({ephemeral, embeds: [errorEmbed('Nothing playing', 'There is no song playing right now.')] });
    pause(interaction.guildId);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Paused', `Paused **${queue.playing.title}**.`)] });
  },
};
