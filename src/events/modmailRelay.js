// Staff replies inside a modmail thread channel are relayed to the user's DM.
const { Events } = require('discord.js');
const { relayThreadToDm } = require('../utils/modmail');

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    if (message.author.bot || !message.guild) return;
    // 2.0.0 (M-25): attachment-only messages are real content — the old
    // content-only gate dropped them before relayThreadToDm ever ran.
    if (!message.content.trim() && !message.attachments.size) return;
    await relayThreadToDm(message.client, message).catch(() => {});
  },
};
