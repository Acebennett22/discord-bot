// Modmail DMs: messages sent to the bot in DMs open/continue a modmail thread.
const { Events } = require('discord.js');
const { relayDmToThread } = require('../utils/modmail');

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    if (message.author.bot || message.guild) return;
    // 2.0.0 (M-25): attachment-only messages are real content — the old
    // content-only gate dropped them before relayDmToThread ever ran.
    if (!message.content.trim() && !message.attachments.size) return;
    await relayDmToThread(message.client, message).catch(() => {});
  },
};
