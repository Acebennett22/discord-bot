const { SlashCommandBuilder } = require('discord.js');
const { resume, getQueue } = require('../../utils/musicQueue');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { requireDJ } = require('../../utils/djCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('resume').setDescription('Resume the paused song.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireDJ(interaction, 'resume'))) return;
    const queue = getQueue(interaction.guildId);
    if (!queue || !queue.playing) return interaction.reply({ephemeral, embeds: [errorEmbed('Nothing playing', 'There is no song playing right now.')] });
    resume(interaction.guildId);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Resumed', `Resumed **${queue.playing.title}**.`)] });
  },
};
