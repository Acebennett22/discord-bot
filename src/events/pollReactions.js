// Poll voting: reaction add/remove on a poll message. One vote per user —
// reacting with a different number moves the vote; removing a reaction
// removes the vote. The tally embed is re-rendered on every change.
// Partial reactions are fetched first (index.js enables partials).
const { Events } = require('discord.js');
const { NUMBER_EMOJIS, getPollByMessage, setVote, removeVote, refreshPollMessage } = require('../utils/polls');
const errorLogger = require('../utils/errorLogger');

async function handleVote(reaction, user, added) {
  // Capture the guild up front so the catch below can log it even if the
  // failure happens before `message` is assigned.
  const guildId = reaction.message?.guildId || null;
  try {
    if (user.bot) return;
    if (reaction.partial) await reaction.fetch().catch(() => null);
    const message = reaction.message;
    if (message.partial) await message.fetch().catch(() => null);
    if (!message.guild) return;
    const emoji = reaction.emoji.name;
    const idx = NUMBER_EMOJIS.indexOf(emoji);
    if (idx === -1) return;
    const poll = await getPollByMessage(message.id);
    if (!poll || poll.ended || idx >= poll.options.length) return;
    // 2.0.0 (M-11): votes used to be read-modify-write through saveVotes —
    // load the whole votes JSON, change one entry, save it back — so two
    // votes landing at the same instant lost one. Write the single entry
    // atomically (JSON_SET / JSON_REMOVE, same as the 1.17.1 button path),
    // then re-read before rendering the tally.
    if (added) {
      const previous = poll.votes[user.id];
      await setVote(poll, user.id, idx);
      // One vote per user: remove their reaction on any other option.
      if (previous !== undefined && previous !== idx) {
        try {
          const oldReaction = message.reactions.cache.get(NUMBER_EMOJIS[previous]);
          await oldReaction?.users.remove(user.id).catch(() => {});
        } catch {}
      }
    } else if (poll.votes[user.id] === idx) {
      await removeVote(poll, user.id);
    } else return;
    const fresh = (await getPollByMessage(message.id)) || poll;
    await refreshPollMessage(message.client, fresh);
  } catch (err) {
    // 1.17.0: this used to be a silent `catch {}` — the poll-votes bug
    // failed here for days with nothing logged. Log it like other handlers.
    await errorLogger.log({ level: 'error', guildId, commandName: 'poll-vote', message: `Poll vote handling failed: ${err?.message || err}`, stack: err?.stack }).catch(() => {});
  }
}

module.exports = [
  {
    name: Events.MessageReactionAdd,
    async execute(reaction, user) { await handleVote(reaction, user, true); },
  },
  {
    name: Events.MessageReactionRemove,
    async execute(reaction, user) { await handleVote(reaction, user, false); },
  },
];
