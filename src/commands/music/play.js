const { SlashCommandBuilder } = require('discord.js');
const { addTrack, getQueue } = require('../../utils/musicQueue');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { requireDJ } = require('../../utils/djCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');
const errorLogger = require('../../utils/errorLogger');
const { describeError } = require('../../utils/describeError');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a song (YouTube search/URL, or a Spotify track link).')
    .addStringOption((o) => o.setName('query').setDescription('Song name or YouTube URL').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireDJ(interaction, 'play'))) return;
    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) return interaction.reply({ephemeral, embeds: [errorEmbed('Not in voice', 'Join a voice channel first, then use /music play.')] });
    const query = interaction.options.getString('query');
    await interaction.deferReply({ ephemeral });
    try {
      const result = await addTrack(interaction.guildId, voiceChannel, interaction.channel, query, { requestedBy: interaction.user.id });
      if (!result.added) return interaction.editReply({embeds: [errorEmbed('Could not play', result.reason)] });
      result.track.requestedBy = interaction.user.id;
      const queue = getQueue(interaction.guildId);
      const nowPlaying = queue.playing && queue.playing.url === result.track.url;
      return interaction.editReply({embeds: [successEmbed(nowPlaying ? 'Now playing' : 'Added to queue', `**${result.track.title}**\n${result.track.url}${nowPlaying ? '' : `\nPosition in queue: ${result.position}`}${result.spotifyNote ? `\n\n_${result.spotifyNote}_` : ''}`)] });
    } catch (err) {
      // Staff Errors, not just the console: a /play failure (search,
      // resolve, stream setup) used to be invisible on the dashboard.
      await errorLogger.log({ level: 'error', guildId: interaction.guildId, commandName: 'play', userId: interaction.user.id, message: `/play failed: ${describeError(err)}`, stack: err?.stack, context: { channelId: interaction.channelId, source: 'oracle-raven' } }).catch(() => {});
      return interaction.editReply({embeds: [errorEmbed('Playback error', 'Could not load that track. Try a different song or URL.')] });
    }
  },
};
