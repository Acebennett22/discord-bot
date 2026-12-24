// Poll voting by button (1.17.1): new polls post one button per option
// (label: option + live count) instead of number-emoji reactions. One vote
// per user — clicking a different option moves the vote, clicking the one
// you already picked removes it. The embed AND the buttons update after
// every vote. Votes are written atomically (code-review finding M-11): a
// single JSON_SET / JSON_REMOVE statement per vote, then the poll is
// re-read so the tally rendered is fresh — two votes landing at the same
// instant can't lose one the way read-modify-write could. Old reaction
// polls keep working through pollReactions.js.
const { Events } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const { getPollByMessage, setVote, removeVote, refreshPollMessage } = require('../utils/polls');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const errorLogger = require('../utils/errorLogger');
const { ephemeralReplies } = require('../utils/ephemeral');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('poll_vote:')) return;
    const parts = interaction.customId.split(':');
    if (parts.length !== 3) return;
    if (interaction.user.bot) return;
    const messageId = parts[1];
    const idx = Number.parseInt(parts[2], 10);
    if (!Number.isInteger(idx)) return;
    // Defer first: the vote is a database write + a message edit, and a
    // slow database must not blow the 3s interaction window.
    await interaction.deferReply({ ephemeral }).catch(() => {});
    const guildId = interaction.guildId;
    try {
      const poll = await getPollByMessage(messageId);
      if (!poll || poll.guild_id !== guildId || !poll.buttons) {
        return interaction.editReply({embeds: [errorEmbed('Poll not found', 'That poll no longer exists.')] }).catch(() => {});
      }
      if (poll.ended || idx < 0 || idx >= poll.options.length) {
        return interaction.editReply({embeds: [errorEmbed('Poll closed', poll.ended ? 'This poll has ended — votes are closed.' : 'That option no longer exists on this poll.')] }).catch(() => {});
      }
      const previous = poll.votes[interaction.user.id];
      if (previous === idx) {
        // Clicking your own pick again removes your vote.
        await removeVote(poll, interaction.user.id);
        delete poll.votes[interaction.user.id];
        const fresh = (await getPollByMessage(messageId)) || poll;
        await refreshPollMessage(interaction.client, fresh);
        return interaction.editReply({embeds: [successEmbed('Vote removed', `You removed your vote for **${poll.options[idx]}**.`)] }).catch(() => {});
      }
      await setVote(poll, interaction.user.id, idx);
      poll.votes[interaction.user.id] = idx;
      const fresh = (await getPollByMessage(messageId)) || poll;
      await refreshPollMessage(interaction.client, fresh);
      return interaction.editReply({embeds: [successEmbed('Vote counted', `You voted for **${poll.options[idx]}**.`)] }).catch(() => {});
    } catch (err) {
      await errorLogger.log({ level: 'error', guildId, commandName: 'poll-vote-button', message: `Poll button vote failed: ${err?.message || err}`, stack: err?.stack }).catch(() => {});
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({embeds: [errorEmbed('Vote failed', 'Something went wrong saving your vote — try again.')] }).catch(() => {});
      }
    }
  },
};
