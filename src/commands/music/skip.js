const { SlashCommandBuilder } = require('discord.js');
const { skip, getQueue } = require('../../utils/musicQueue');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { requireDJ } = require('../../utils/djCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('skip').setDescription('Skip the current song.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireDJ(interaction, 'skip'))) return;
    const queue = getQueue(interaction.guildId);
    if (!queue || !queue.playing) return interaction.reply({ephemeral, embeds: [errorEmbed('Nothing playing', 'There is no song playing right now.')] });
    const title = queue.playing.title;
    skip(interaction.guildId);
    return interaction.reply({ephemeral,  embeds: [successEmbed('Skipped', `Skipped **${title}**.`)] });
  },
};
