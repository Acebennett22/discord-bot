const { SlashCommandBuilder } = require('discord.js');
const { stop, getQueue } = require('../../utils/musicQueue');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { requireDJ } = require('../../utils/djCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('stop').setDescription('Stop playback, clear the queue, and leave voice.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireDJ(interaction, 'stop'))) return;
    if (!getQueue(interaction.guildId)) return interaction.reply({ephemeral, embeds: [errorEmbed('Nothing playing', 'There is no music playing right now.')] });
    stop(interaction.guildId);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Stopped', 'Playback stopped, queue cleared, and I left the voice channel.')] });
  },
};
