// 2.1.8: whether command replies in a guild should be ephemeral (only
// the person who ran the command sees them). Staff toggle it in General
// settings; on by default, so commands stay quiet unless a server opts
// out. Reads through getGuildSettings, so the 60s cache applies and a
// dashboard change takes effect within a minute, no restart needed.
// DMs (no guild) always read true — ephemeral is meaningless there, and
// the flag is ignored by Discord in DMs anyway.
const { getGuildSettings } = require('./guildSettings');

async function ephemeralReplies(guildId) {
  if (!guildId) return true;
  const settings = await getGuildSettings(guildId).catch(() => null);
  return settings ? settings.ephemeralCommands !== false : true;
}

module.exports = { ephemeralReplies };
