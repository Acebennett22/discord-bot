// Guild leave/removal (2.2.29): logged to botLogChannelId with server
// name/id/owner/member count. Fires for kicks, bans, server deletes, and
// the bot's own leaves (blacklist sweep, /owner leave-server) alike —
// those paths log their own reason first, this is the catch-all record.
// GuildDelete also fires when a guild becomes unavailable (outage), so
// unavailable guilds are skipped instead of logged as leaves.
const { Events } = require('discord.js');
const { announceGuildChange, setBotLogClient } = require('../utils/botLogs');
const { isGuildBlacklisted } = require('../utils/blacklist');
const { recordGuildDeparture } = require('../utils/guildData');

module.exports = {
  name: Events.GuildDelete,
  async execute(guild, client) {
    if (!guild.available) return;
    setBotLogClient(client);
    console.log(`[guilds] Left ${guild.name} (${guild.id}).`);
    // Public hosting retention: schedule this guild's data purge
    // (default 30 days; re-adding cancels — guildCreate).
    await recordGuildDeparture(guild.id, guild.name).catch(() => {});
    const blacklisted = await isGuildBlacklisted(guild.id).catch(() => false);
    await announceGuildChange(guild, false, blacklisted ? 'Left a **blacklisted** server.' : undefined);
  },
};
