// Guild join (2.2.29): blacklisted servers are left immediately (and
// never served); every other join is logged to botLogChannelId with
// server name/id/owner/member count.
const { Events } = require('discord.js');
const { isGuildBlacklisted } = require('../utils/blacklist');
const { cancelGuildDeparture } = require('../utils/guildData');
const { getGuildSettings, setGuildSettings } = require('../utils/guildSettings');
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
    // Re-adding cancels any pending data purge for this guild.
    await cancelGuildDeparture(guild.id).catch(() => {});
    // Public-hosting safe default: anti-nuke ON for brand-new guilds
    // (kick at 5 destructive actions/60s; admins get a much higher
    // threshold, owner/bot exempt). Only when no settings row exists
    // yet — existing guilds keep whatever they chose.
    try {
      const existing = await getGuildSettings(guild.id);
      if (!existing._fromDb) await setGuildSettings(guild.id, { antinukeEnabled: true });
    } catch { /* defaults still apply */ }
    console.log(`[guilds] Joined ${guild.name} (${guild.id}, ${guild.memberCount ?? '?'} members).`);
    await announceGuildChange(guild, true);
  },
};
