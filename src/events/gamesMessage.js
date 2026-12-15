const { Events } = require('discord.js');
const { handleGameMessage } = require('../utils/games');
module.exports = {
  name: Events.MessageCreate,
  async execute(message) { await handleGameMessage(message).catch(() => {}); },
};
