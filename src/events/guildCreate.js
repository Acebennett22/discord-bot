// Guild join (2.2.29): blacklisted servers are left immediately (and
// never served); every other join is logged to botLogChannelId with
// server name/id/owner/member count.
const { Events } = require('discord.js');
const { isGuildBlacklisted } = require('../utils/blacklist');
const { announceGuildChange, setBotLogClient } = require('../utils/botLogs');

module.exports = {
  name: Events.GuildCreate,
  async execute(guild, client) {
    setBotLogClient(client);
    if (await isGuildBlacklisted(guild.id)) {
      console.log(`[blacklist] Joined blacklisted guild ${guild.name} (${guild.id}) — leaving.`);
      // No announce here: guildDelete logs the leave (labelled blacklisted).
      await guild.leave().catch(() => {});
      return;
    }
    console.log(`[guilds] Joined ${guild.name} (${guild.id}, ${guild.memberCount ?? '?'} members).`);
    await announceGuildChange(guild, true);
  },
};
