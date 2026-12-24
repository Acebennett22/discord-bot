// Server analytics: daily per-guild counters (member count, joins,
// leaves, messages, commands) plus on-demand aggregates for the
// dashboard Analytics module.
//
// Where each series comes from (no double-counting):
//   * messages — counted in memory by recordMessage() (messageCreate)
//     and flushed to guild_daily_stats + guild_daily_channel_stats
//     every 10 minutes. No DB write per message, and the per-channel
//     split is what makes "top channels by messages" possible at all:
//     message_logs only holds deleted/edited messages, so it can never
//     answer that. Channel message history starts when this counter
//     ships; earlier days honestly show 0.
//   * commands — NOT counter-incremented. Every command already lands
//     in command_logs (database.logCommand), so daily/per-channel
//     command counts are derived from that log (backfilled into the
//     counter tables, and re-derived on read so today is exact).
//     Incrementing a counter next to logCommand as well would count
//     each command twice once the backfill ran.
//   * joins — bot_join_stats.total_joins (human joins, recorded on
//     every GuildMemberAdd by botTracker), backfilled per day.
//   * leaves — invite_uses.left_at (only members whose join was
//     invite-tracked; the only departure history the bot has).
//   * member_count — hourly snapshot of guild.memberCount; days with
//     no snapshot carry the last known count forward for the chart
//     (memberCountKnown=false marks the carried days).
// Counter days are UTC dates (the join/message counters always used
// UTC); command_logs.created_at is grouped by DATE() in the DB
// session timezone, so a command near midnight can land on the
// neighbouring day versus the message counter. Accepted, noted here.
const db = require('./database');

let started = false;

// Pending message counts, keyed by day so a flush after midnight still
// credits the day the messages were sent (the old counter credited
// the flush day). Entries survive a failed/disabled flush and retry
// on the next one instead of being dropped.
const dailyPending = new Map(); // `${guildId}|${date}` -> messages
const channelPending = new Map(); // `${guildId}|${date}|${channelId}` -> messages

function dateStr(at = new Date()) {
  return at.toISOString().slice(0, 10);
}

function recordMessage(guildId, channelId = null, at = new Date()) {
  if (!guildId) return;
  const date = dateStr(at);
  const dailyKey = `${guildId}|${date}`;
  dailyPending.set(dailyKey, (dailyPending.get(dailyKey) || 0) + 1);
  if (channelId) {
    const channelKey = `${guildId}|${date}|${channelId}`;
    channelPending.set(channelKey, (channelPending.get(channelKey) || 0) + 1);
  }
}

function pendingCounterCount() {
  let total = 0;
  for (const n of dailyPending.values()) total += n;
  return total;
}

async function flushCounters() {
  if (!db.isEnabled()) return { flushed: 0, pending: pendingCounterCount() };
  let flushed = 0;
  const daily = [...dailyPending.entries()];
  dailyPending.clear();
  for (const [key, count] of daily) {
    const [guildId, date] = key.split('|');
    const res = await db.query(
      'INSERT INTO guild_daily_stats (guild_id, date, messages_count) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE messages_count = messages_count + VALUES(messages_count)',
      [guildId, date, count],
    );
    // db.query returns null on failure — re-queue instead of losing it.
    if (res) flushed += count;
    else dailyPending.set(key, (dailyPending.get(key) || 0) + count);
  }
  const channels = [...channelPending.entries()];
  channelPending.clear();
  for (const [key, count] of channels) {
    const [guildId, date, channelId] = key.split('|');
    const res = await db.query(
      'INSERT INTO guild_daily_channel_stats (guild_id, date, channel_id, messages_count) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE messages_count = messages_count + VALUES(messages_count)',
      [guildId, date, channelId, count],
    );
    if (!res) channelPending.set(key, (channelPending.get(key) || 0) + count);
  }
  return { flushed, pending: pendingCounterCount() };
}

// Backwards-compatible name (premiumReady / older callers).
const flushMessageCounts = flushCounters;

// Idempotent absolute-value backfill from the logs that already hold
// history. Safe to re-run hourly: each statement SETS the derived
// column from its source log, never increments, so re-running cannot
// double-count. Bounded to the last `days` days.
async function backfillDailyStats(days = 90) {
  if (!db.isEnabled()) return false;
  const window = Math.min(365, Math.max(1, Math.floor(days) || 90));
  const since = `DATE_SUB(CURDATE(), INTERVAL ${window} DAY)`;
  await db.query(
    `INSERT INTO guild_daily_stats (guild_id, date, joins)
     SELECT guild_id, date, total_joins FROM bot_join_stats WHERE date >= ${since}
     ON DUPLICATE KEY UPDATE joins = VALUES(joins)`,
  );
  await db.query(
    `INSERT INTO guild_daily_stats (guild_id, date, leaves)
     SELECT guild_id, DATE(left_at), COUNT(*) FROM invite_uses
     WHERE left_at IS NOT NULL AND left_at >= ${since} GROUP BY guild_id, DATE(left_at)
     ON DUPLICATE KEY UPDATE leaves = VALUES(leaves)`,
  );
  await db.query(
    `INSERT INTO guild_daily_stats (guild_id, date, commands_count)
     SELECT guild_id, DATE(created_at), COUNT(*) FROM command_logs
     WHERE guild_id IS NOT NULL AND created_at >= ${since} GROUP BY guild_id, DATE(created_at)
     ON DUPLICATE KEY UPDATE commands_count = VALUES(commands_count)`,
  );
  await db.query(
    `INSERT INTO guild_daily_channel_stats (guild_id, date, channel_id, commands_count)
     SELECT guild_id, DATE(created_at), channel_id, COUNT(*) FROM command_logs
     WHERE guild_id IS NOT NULL AND channel_id IS NOT NULL AND created_at >= ${since}
     GROUP BY guild_id, DATE(created_at), channel_id
     ON DUPLICATE KEY UPDATE commands_count = VALUES(commands_count)`,
  );
  return true;
}

async function snapshotDailyStats(client) {
  if (!db.isEnabled()) return;
  await flushCounters();
  await backfillDailyStats(90).catch(() => {});
  const today = dateStr();
  for (const guild of client.guilds.cache.values()) {
    const joinsRows =
      (await db
        .query('SELECT total_joins FROM bot_join_stats WHERE guild_id = ? AND date = ?', [guild.id, today])
        .catch(() => [])) || [];
    const leavesRows =
      (await db
        .query(
          'SELECT COUNT(*) AS c FROM invite_uses WHERE guild_id = ? AND left_at IS NOT NULL AND DATE(left_at) = ?',
          [guild.id, today],
        )
        .catch(() => [])) || [];
    await db
      .query(
        'INSERT INTO guild_daily_stats (guild_id, date, member_count, joins, leaves) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE member_count = VALUES(member_count), joins = VALUES(joins), leaves = VALUES(leaves)',
        [guild.id, today, guild.memberCount || 0, joinsRows[0]?.total_joins || 0, leavesRows[0]?.c || 0],
      )
      .catch(() => {});
  }
}

// --- Pure aggregation helpers (unit-tested) -----------------------------

function normalizeDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    // mysql2 builds DATE values at local midnight — read the local
    // components back instead of toISOString (which can shift a day).
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

function addDays(date, delta) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

// Expand sparse DB rows into one entry per day for the last `days`
// days ending `endDate` (inclusive). Missing days are zeros; a
// member_count of 0/null means "no snapshot that day" (the bot is in
// the guild, so a real count is >= 1) and carries the last known
// count forward with memberCountKnown=false.
function fillDailySeries(rows, days = 30, endDate = dateStr()) {
  const window = Math.min(365, Math.max(1, Math.floor(days) || 30));
  const byDate = new Map();
  for (const row of rows || []) {
    const date = normalizeDate(row.date);
    if (date) byDate.set(date, row);
  }
  const series = [];
  let lastMemberCount = null;
  for (let i = window - 1; i >= 0; i--) {
    const date = addDays(endDate, -i);
    const row = byDate.get(date) || {};
    const known = num(row.member_count) > 0;
    if (known) lastMemberCount = num(row.member_count);
    series.push({
      date,
      member_count: known ? num(row.member_count) : lastMemberCount,
      memberCountKnown: known,
      messages_count: num(row.messages_count),
      commands_count: num(row.commands_count),
      joins: num(row.joins),
      leaves: num(row.leaves),
    });
  }
  return series;
}

function summarizeDaily(series) {
  const list = series || [];
  const sum = (key) => list.reduce((total, d) => total + num(d[key]), 0);
  const known = list.filter((d) => d.memberCountKnown && d.member_count != null);
  const memberStart = known.length ? known[0].member_count : null;
  const memberEnd = known.length ? known[known.length - 1].member_count : null;
  const joins = sum('joins');
  const leaves = sum('leaves');
  const messages = sum('messages_count');
  const commands = sum('commands_count');
  const peak = (key) => list.reduce((best, d) => (num(d[key]) > num(best?.[key]) ? d : best), null);
  return {
    days: list.length,
    joins,
    leaves,
    net: joins - leaves,
    messages,
    commands,
    avgMessagesPerDay: list.length ? Math.round((messages / list.length) * 10) / 10 : 0,
    avgCommandsPerDay: list.length ? Math.round((commands / list.length) * 10) / 10 : 0,
    memberStart,
    memberEnd,
    memberChange: memberStart != null && memberEnd != null ? memberEnd - memberStart : null,
    peakMessagesDay: messages ? peak('messages_count') : null,
    peakCommandsDay: commands ? peak('commands_count') : null,
    hasData: Boolean(joins || leaves || messages || commands || known.length),
  };
}

// Merge per-channel message counts with per-channel command counts
// into one ranked list. Either side may be empty (e.g. message
// counters only started recently, commands go back further).
function mergeChannelActivity(messageRows, commandRows, limit = 10) {
  const byChannel = new Map();
  const entry = (channelId) => {
    if (!byChannel.has(channelId))
      byChannel.set(channelId, { channel_id: channelId, messages: 0, commands: 0, total: 0 });
    return byChannel.get(channelId);
  };
  for (const row of messageRows || []) {
    if (!row.channel_id) continue;
    const e = entry(String(row.channel_id));
    e.messages += num(row.messages ?? row.messages_count);
  }
  for (const row of commandRows || []) {
    if (!row.channel_id) continue;
    const e = entry(String(row.channel_id));
    e.commands += num(row.uses ?? row.commands ?? row.commands_count);
  }
  for (const e of byChannel.values()) e.total = e.messages + e.commands;
  return [...byChannel.values()]
    .filter((e) => e.total > 0)
    .sort((a, b) => b.total - a.total || b.messages - a.messages || a.channel_id.localeCompare(b.channel_id))
    .slice(0, Math.max(1, Math.floor(limit) || 10));
}

// Inline-SVG geometry (no chart library). Values may contain nulls
// (unknown member counts) — line points skip them, bars render 0.
//
// The default padding reserves room INSIDE the viewBox for axis info:
// y-axis tick labels on the left, date labels along the bottom, and
// headroom at the top/right so line dots (r=2.5, stroke 2) and the
// tallest bar never touch — let alone cross — the chart border.
// `padding` may still be a single number (uniform, used by tests) or
// a { top, right, bottom, left } object.
const CHART_PADDING = { top: 14, right: 14, bottom: 26, left: 52 };

function chartPlot(width, height, padding) {
  const p =
    padding == null
      ? CHART_PADDING
      : typeof padding === 'number'
        ? { top: padding, right: padding, bottom: padding, left: padding }
        : { ...CHART_PADDING, ...padding };
  const left = Math.min(Math.max(0, p.left), width);
  const top = Math.min(Math.max(0, p.top), height);
  const right = Math.max(left, width - Math.max(0, p.right));
  const bottom = Math.max(top, height - Math.max(0, p.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

// Short tick labels ("950", "1.2k", "3.4M") so a big count can never
// outgrow the reserved left gutter and spill outside the chart.
function chartTickLabel(value) {
  const v = Number(value) || 0;
  const abs = Math.abs(v);
  const trim = (n) => String(Math.round(n * 10) / 10).replace(/\.0$/, '');
  if (abs >= 1e9) return `${trim(v / 1e9)}B`;
  if (abs >= 1e6) return `${trim(v / 1e6)}M`;
  if (abs >= 1e4) return `${trim(v / 1e3)}k`;
  return String(Math.round(v));
}

function yTicks(plot, min, max) {
  const mid = min + (max - min) / 2;
  return [max, mid, min].map((value) => ({
    value,
    label: chartTickLabel(value),
    y: Math.round((plot.bottom - ((value - min) / (max - min || 1)) * plot.height) * 10) / 10,
  }));
}

function svgLine(values, { width = 720, height = 180, padding } = {}) {
  const plot = chartPlot(width, height, padding);
  const present = (values || []).filter((v) => v != null && Number.isFinite(Number(v))).map(Number);
  if (!present.length)
    return { points: '', dots: [], min: 0, max: 0, plot, ticks: yTicks(plot, 0, 1) };
  let min = Math.min(...present);
  let max = Math.max(...present);
  if (min === max) {
    min = Math.max(0, min - 1);
    max += 1;
  }
  const stepX = values.length > 1 ? plot.width / (values.length - 1) : 0;
  const dots = [];
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(Number(v))) return;
    const x = Math.round((plot.left + i * stepX) * 10) / 10;
    const y =
      Math.round((plot.bottom - ((Number(v) - min) / (max - min)) * plot.height) * 10) / 10;
    dots.push({ x, y, value: Number(v), index: i });
  });
  return {
    points: dots.map((d) => `${d.x},${d.y}`).join(' '),
    dots,
    min,
    max,
    plot,
    ticks: yTicks(plot, min, max),
  };
}

function svgBarGroups(seriesList, { width = 720, height = 180, padding, gap = 2 } = {}) {
  const plot = chartPlot(width, height, padding);
  const lists = (seriesList || []).map((s) => (s || []).map((v) => num(v)));
  const count = Math.max(0, ...lists.map((s) => s.length));
  const max = Math.max(0, ...lists.flat());
  if (!count) return { groups: lists.map(() => []), max: 0, plot, ticks: yTicks(plot, 0, 1) };
  const groupW = plot.width / count;
  const barW = Math.max(1, (groupW - gap) / Math.max(1, lists.length));
  const groups = lists.map((values, seriesIndex) =>
    values.map((value, i) => {
      const h = max ? (value / max) * plot.height : 0;
      return {
        x: Math.round((plot.left + i * groupW + seriesIndex * barW) * 10) / 10,
        y: Math.round((plot.bottom - h) * 10) / 10,
        // Clamp to the plot's right edge: at 90 days barW floors at 1
        // and the last bars could otherwise cross the border.
        width:
          Math.round(
            Math.max(
              0,
              Math.min(Math.max(1, barW - 1), plot.right - (plot.left + i * groupW + seriesIndex * barW)),
            ) * 10,
          ) / 10,
        height: Math.round(h * 10) / 10,
        value,
        index: i,
      };
    }),
  );
  return { groups, max, plot, ticks: yTicks(plot, 0, Math.max(max, 1)) };
}

// --- Reads ----------------------------------------------------------------

function clampDays(days) {
  return [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
}

async function getDailyStats(guildId, days = 30) {
  if (!db.isEnabled()) return [];
  const window = clampDays(days);
  const rows =
    (await db.query(
      'SELECT date, member_count, messages_count, commands_count, joins, leaves FROM guild_daily_stats WHERE guild_id = ? AND date >= DATE_SUB(CURDATE(), INTERVAL ? DAY) ORDER BY date',
      [guildId, window],
    )) || [];
  // Commands are re-derived from command_logs on read so today's count
  // is exact even between hourly backfills (and a day the backfill has
  // not reached yet still shows). The stored column is the fallback
  // if the log query fails.
  const commandRows = await db.query(
    'SELECT DATE(created_at) AS date, COUNT(*) AS commands_count FROM command_logs WHERE guild_id = ? AND created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY) GROUP BY DATE(created_at)',
    [guildId, window],
  );
  if (commandRows) {
    const byDate = new Map(rows.map((r) => [normalizeDate(r.date), r]));
    for (const cmd of commandRows) {
      const date = normalizeDate(cmd.date);
      const row = byDate.get(date) || { date };
      row.commands_count = num(cmd.commands_count);
      if (!byDate.has(date)) {
        rows.push(row);
        byDate.set(date, row);
      }
    }
  }
  return fillDailySeries(rows, window);
}

async function getTopChannels(guildId, days = 30, limit = 10) {
  if (!db.isEnabled()) return [];
  const window = clampDays(days);
  const messageRows =
    (await db.query(
      'SELECT channel_id, SUM(messages_count) AS messages FROM guild_daily_channel_stats WHERE guild_id = ? AND date >= DATE_SUB(CURDATE(), INTERVAL ? DAY) GROUP BY channel_id',
      [guildId, window],
    )) || [];
  const commandRows =
    (await db.query(
      'SELECT channel_id, COUNT(*) AS uses FROM command_logs WHERE guild_id = ? AND channel_id IS NOT NULL AND created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY) GROUP BY channel_id',
      [guildId, window],
    )) || [];
  return mergeChannelActivity(messageRows, commandRows, limit);
}

async function getTopCommands(guildId, days = 30, limit = 10) {
  if (!db.isEnabled()) return [];
  return (
    (await db.query(
      'SELECT command_name, COUNT(*) AS uses FROM command_logs WHERE guild_id = ? AND created_at >= DATE_SUB(CURDATE(), INTERVAL ? DAY) GROUP BY command_name ORDER BY uses DESC LIMIT ?',
      [guildId, clampDays(days), limit],
    )) || []
  );
}

async function getTopUsersByXp(guildId, limit = 10) {
  if (!db.isEnabled()) return [];
  return (
    (await db.query('SELECT user_id, xp, level FROM user_levels WHERE guild_id = ? ORDER BY xp DESC LIMIT ?', [
      guildId,
      limit,
    ])) || []
  );
}

async function getTopChannelsByCommands(guildId, limit = 10) {
  if (!db.isEnabled()) return [];
  return (
    (await db.query(
      'SELECT channel_id, COUNT(*) AS uses FROM command_logs WHERE guild_id = ? AND channel_id IS NOT NULL AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY channel_id ORDER BY uses DESC LIMIT ?',
      [guildId, limit],
    )) || []
  );
}

async function getTopUsersByCommands(guildId, limit = 10) {
  if (!db.isEnabled()) return [];
  return (
    (await db.query(
      'SELECT user_id, commands_used FROM user_stats WHERE guild_id = ? ORDER BY commands_used DESC LIMIT ?',
      [guildId, limit],
    )) || []
  );
}

function startAnalytics(client) {
  if (started) return;
  started = true;
  setInterval(() => flushCounters().catch(() => {}), 10 * 60 * 1000);
  setInterval(() => snapshotDailyStats(client).catch(() => {}), 60 * 60 * 1000);
  // Snapshot (and backfill history) once shortly after startup so
  // today's row exists and the dashboard has the derived history.
  setTimeout(() => snapshotDailyStats(client).catch(() => {}), 30_000);
}

module.exports = {
  recordMessage,
  flushCounters,
  flushMessageCounts,
  snapshotDailyStats,
  backfillDailyStats,
  getDailyStats,
  getTopChannels,
  getTopCommands,
  getTopUsersByXp,
  getTopChannelsByCommands,
  getTopUsersByCommands,
  startAnalytics,
  pendingCounterCount,
  // Pure helpers, exported for tests / dashboard chart geometry.
  dateStr,
  addDays,
  normalizeDate,
  fillDailySeries,
  summarizeDaily,
  mergeChannelActivity,
  svgLine,
  svgBarGroups,
  chartTickLabel,
  clampDays,
};
