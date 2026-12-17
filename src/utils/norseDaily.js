// Daily Hávamál verse auto-post (2.2.25): per-guild channel set with
// /norse dailysetup; posts once a day at/after 08:00 server time.
const db = require('./database');
const { HAVAMAL } = require('./norseContent');
const { infoEmbed } = require('./embeds');

async function ensureTable() {
  if (!db.isEnabled()) return false;
  await db.query(`CREATE TABLE IF NOT EXISTS norse_daily (
    guild_id VARCHAR(32) PRIMARY KEY,
    channel_id VARCHAR(32) NOT NULL,
    last_posted DATE NULL
  )`).catch(() => {});
  return true;
}

async function setDailyChannel(guildId, channelId) {
  if (!await ensureTable()) return false;
  const res = await db.query(
    'INSERT INTO norse_daily (guild_id, channel_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE channel_id = VALUES(channel_id)',
    [guildId, channelId],
  ).catch(() => null);
  return res !== null;
}

async function clearDailyChannel(guildId) {
  if (!await ensureTable()) return false;
  await db.query('DELETE FROM norse_daily WHERE guild_id = ?', [guildId]).catch(() => {});
  return true;
}

function verseOfDay(date = new Date()) {
  const day = Math.floor(date.getTime() / 86_400_000);
  return HAVAMAL[day % HAVAMAL.length];
}

let started = false;
function startNorseDaily(client) {
  if (started) return;
  started = true;
  const tick = async () => {
    if (!db.isEnabled() || new Date().getHours() < 8) return;
    await ensureTable();
    const rows = await db.query('SELECT guild_id, channel_id FROM norse_daily WHERE last_posted IS NULL OR last_posted < CURDATE()').catch(() => null);
    for (const row of rows || []) {
      const guild = client.guilds.cache.get(row.guild_id);
      const channel = guild?.channels.cache.get(row.channel_id)
        || await guild?.channels.fetch(row.channel_id).catch(() => null);
      if (!channel?.isTextBased()) continue;
      const entry = verseOfDay();
      const sent = await channel.send({ embeds: [infoEmbed(`📜 Hávamál ${entry.verse} — verse of the day`, `*${entry.text}*`).setColor(0x8b5a2b)] }).catch(() => null);
      if (sent) await db.query('UPDATE norse_daily SET last_posted = CURDATE() WHERE guild_id = ?', [row.guild_id]).catch(() => {});
    }
  };
  setInterval(() => tick().catch(() => {}), 30 * 60_000).unref?.();
  tick().catch(() => {});
}

module.exports = { setDailyChannel, clearDailyChannel, startNorseDaily, verseOfDay };
