// Per-server /kinky opt-out list (2.2.10). Consent first: opted-out users
// cannot be targeted, and opting out is always allowed anywhere.
const db = require('./database');
async function isOptedOut(guildId, userId) {
  const rows = await db.query(
    'SELECT 1 FROM kinky_optouts WHERE guild_id = ? AND user_id = ? LIMIT 1',
    [guildId, userId],
  ).catch(() => []);
  return Boolean(rows?.length);
}
async function setOptOut(guildId, userId, out) {
  if (out) {
    await db.query('INSERT IGNORE INTO kinky_optouts (guild_id, user_id) VALUES (?, ?)', [guildId, userId]);
  } else {
    await db.query('DELETE FROM kinky_optouts WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  }
}
module.exports = { isOptedOut, setOptOut };
