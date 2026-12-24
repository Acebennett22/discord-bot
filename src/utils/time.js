// Shared time/message-reference helpers — the single home for what used
// to be copy-pasted per feature (parseDuration x4, formatUptime x5,
// parseMessageRef x3). The copies had diverged, so the differences that
// callers relied on are options here, not separate implementations:
//   - parseDuration: only tempban accepted `w`; only tempRoles capped at
//     365d; only tempban/tempRoles rejected 0. Rejecting 0 is now the
//     default for everyone (the other callers already treated 0/null as
//     invalid), `w` and the cap stay opt-in per caller.
//   - formatUptime: each caller had its own output shape — `style` picks
//     the exact old shape; dashboard passed seconds, everyone else ms.
//   - parseMessageRef: quote accepted discordapp.com links and 15-25
//     digit bare IDs and needed the guild id back; bookmark/embed took
//     discord.com links and 17-20 digit IDs. The link superset is now
//     shared, the bare-ID length range stays opt-in.

const DURATION_MULTIPLIERS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };

// "45s" | "90m" | "12h" | "7d" (-> ms), or null. Options:
//   units: allowed unit letters (default 'smhd'; tempban passes 'smhdw')
//   maxMs: reject durations longer than this (tempRoles passes 365d)
function parseDuration(str, { units = 'smhd', maxMs = null } = {}) {
  const m = new RegExp(`^(\\d+)([${units}])$`).exec(String(str || '').trim().toLowerCase());
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n * DURATION_MULTIPLIERS[m[2]];
  if (maxMs !== null && ms > maxMs) return null;
  return ms;
}

// Human uptime. Options:
//   style: 'full'     "1d 2h 3m" always        (/utility status)
//          'seconds'  "1d 2h 3m 4s" always    (/utility uptime)
//          'compact'  "1d 2h" / "2h 3m" / "3m" (presence rotation)
//          'host'     "1d 2h 3m" / "3m", zero parts dropped except minutes
//                     (/utility hostinfo, with invalid: 'unavailable')
//          'dashboard' "1d 2h 3m" / "2h 3m" / "3m 4s" / "4s"
//                     (staff overview, with invalid: '—', unit: 's')
//   unit: 'ms' (default) or 's' — what the value is measured in.
//   invalid: string to return for a non-number / non-finite / negative
//     value. Without it, such values read as 0 (client.uptime is null
//     before ready, and the old status/uptime copies printed 0s for it).
function formatUptime(value, { style = 'full', unit = 'ms', invalid = undefined } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    if (invalid !== undefined) return invalid;
    value = 0;
  }
  const s = Math.floor(unit === 's' ? value : value / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  switch (style) {
    case 'seconds': return `${d}d ${h}h ${m}m ${sec}s`;
    case 'compact':
      if (d > 0) return `${d}d ${h}h`;
      if (h > 0) return `${h}h ${m}m`;
      return `${m}m`;
    case 'host': {
      const parts = [];
      if (d) parts.push(`${d}d`);
      if (h || d) parts.push(`${h}h`);
      parts.push(`${m}m`);
      return parts.join(' ');
    }
    case 'dashboard':
      if (d > 0) return `${d}d ${h}h ${m}m`;
      if (h > 0) return `${h}h ${m}m`;
      if (m > 0) return `${m}m ${sec}s`;
      return `${sec}s`;
    default: return `${d}d ${h}h ${m}m`; // 'full'
  }
}

// Message reference -> { guildId, channelId, messageId }, or null.
// Accepts a discord.com / discordapp.com message link, or a bare message
// ID (channelId null; guildId is the caller's guild, passed as the second
// argument). Options: minIdLength/maxIdLength for the bare-ID form
// (default 17-20, current snowflakes; quote passes 15-25 as before).
function parseMessageRef(ref, guildId = null, { minIdLength = 17, maxIdLength = 20 } = {}) {
  const link = /discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)/.exec(ref || '');
  if (link) return { guildId: link[1], channelId: link[2], messageId: link[3] };
  const trimmed = String(ref || '').trim();
  if (new RegExp(`^\\d{${minIdLength},${maxIdLength}}$`).test(trimmed)) {
    return { guildId, channelId: null, messageId: trimmed };
  }
  return null;
}

module.exports = { parseDuration, formatUptime, parseMessageRef };
