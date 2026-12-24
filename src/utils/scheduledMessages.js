// Scheduled messages / announcements (3.1.0 dashboard CRUD on top of
// the existing scheduled_messages table + 1-minute scheduler loop).
//
// One row is one announcement schedule:
//   recurrence 'once'   — send at send_at, then sent = 1 (the original
//                         /tools schedule behaviour, unchanged)
//   recurrence 'daily'  — send every day at the same local wall-clock
//                         time in `timezone`; send_at always holds the
//                         NEXT run as a UTC timestamp
//   recurrence 'weekly' — same, every week on the same local weekday
//   paused = 1          — scheduler skips the row until resumed
//
// Timezone math uses only the Intl API (no date library): a wall-clock
// time in an IANA zone is converted to UTC by iterating the zone offset
// Intl reports. DST policy, deliberately:
//   - Spring-forward gap (02:30 does not exist): the run shifts forward
//     past the gap (03:30 local) — the announcement still goes out that
//     morning instead of vanishing or firing an hour early.
//   - Fall-back fold (01:30 happens twice): the FIRST occurrence wins,
//     so a daily announcement never posts twice for one local date.
// Next-run calculation preserves the local wall time across DST, so a
// daily 09:00 America/New_York announcement is 14:00Z in winter and
// 13:00Z in summer — never a fixed 24h interval.
const db = require('./database');
const { parseJsonObject } = require('./jsonColumns');

const RECURRENCES = ['once', 'daily', 'weekly'];
const CONTENT_MAX = 2000;
const EMBED_TITLE_MAX = 256;
const EMBED_DESCRIPTION_MAX = 4000;

// Missed-run policy (bot down / paused deploy / long outage): a run that
// is only recently missed still sends once; anything staler is skipped
// and the schedule advances to its next future occurrence — never a
// burst of backlogged announcements. Recurring announcements go stale
// fast (a 09:00 daily post at 23:00 is wrong), one-offs get a day.
const MISSED_RECURRING_MS = 6 * 60 * 60_000;
const MISSED_ONCE_MS = 24 * 60 * 60_000;

// Common zones for the dashboard picker (the field also accepts any
// IANA name typed in full — validation is Intl, not this list).
const COMMON_TIMEZONES = [
  'UTC', 'America/New_York', 'America/Chicago', 'America/Denver',
  'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage',
  'Pacific/Honolulu', 'America/Toronto', 'America/Mexico_City',
  'America/Sao_Paulo', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
  'Europe/Moscow', 'Africa/Cairo', 'Asia/Dubai', 'Asia/Karachi',
  'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Bangkok', 'Asia/Singapore',
  'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland',
];

function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timeZone.trim() });
    return true;
  } catch {
    return false;
  }
}

const partsFormatters = new Map();
function zonedParts(date, timeZone) {
  let fmt = partsFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23', weekday: 'short',
    });
    partsFormatters.set(timeZone, fmt);
  }
  const parts = {};
  for (const part of fmt.formatToParts(date)) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    // h23 can report hour 24 at midnight in some ICU versions.
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday),
  };
}

// Zone offset at an instant: (local wall time read as UTC) - instant.
function zoneOffsetMs(date, timeZone) {
  const p = zonedParts(date, timeZone);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wallAsUtc - Math.floor(date.getTime() / 1000) * 1000;
}

// Wall-clock time in a zone -> UTC Date. Iterates the offset to a fixed
// point; the two DST edge cases fall out of which offset is picked:
//   fold (ambiguous): the first guess lands before the transition, so
//     the pre-transition offset wins = first occurrence.
//   gap (nonexistent): the iteration oscillates between the offsets on
//     either side; neither reproduces the wall time, so the earlier
//     (pre-transition) offset is used, landing after the gap.
function zonedTimeToUtc(wall, timeZone) {
  const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second || 0);
  let utc = wallAsUtc - zoneOffsetMs(new Date(wallAsUtc), timeZone);
  for (let i = 0; i < 3; i++) {
    const next = wallAsUtc - zoneOffsetMs(new Date(utc), timeZone);
    if (next === utc) break;
    utc = next;
  }
  const check = zonedParts(new Date(utc), timeZone);
  const matches = check.year === wall.year && check.month === wall.month && check.day === wall.day
    && check.hour === wall.hour && check.minute === wall.minute;
  if (!matches) {
    // Gap: use the offset from before the transition so the result is
    // the wall time shifted forward past the missing hour(s).
    const beforeOffset = zoneOffsetMs(new Date(wallAsUtc - 24 * 60 * 60_000), timeZone);
    utc = wallAsUtc - beforeOffset;
  }
  return new Date(utc);
}

function addDaysToWallDate(wall, days) {
  const d = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

// Next occurrence strictly after `from`, preserving the anchor's local
// wall time (and, for weekly, its local weekday). The anchor is the
// row's current send_at, so advancing after a send — or skipping a
// backlog of missed runs in one step — is the same call.
function nextRunAfter({ recurrence, timezone, anchor, localTime, localWeekday }, from) {
  if (recurrence === 'once') return null;
  const anchorWall = zonedParts(anchor, timezone);
  // The stored local_time/local_weekday win over the anchor's wall time:
  // after a spring-forward gap day the anchor itself is the shifted
  // 03:30 run, and deriving from it would drift a 02:30 daily schedule
  // to 03:30 forever. The stored wall time restores 02:30 next day.
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(localTime || '');
  if (timeMatch) {
    anchorWall.hour = Number(timeMatch[1]);
    anchorWall.minute = Number(timeMatch[2]);
    anchorWall.second = 0;
  }
  if (Number.isInteger(localWeekday)) anchorWall.weekday = localWeekday;
  const fromWall = zonedParts(from, timezone);
  let date = { year: fromWall.year, month: fromWall.month, day: fromWall.day };
  if (recurrence === 'weekly') {
    const delta = (anchorWall.weekday - fromWall.weekday + 7) % 7;
    date = addDaysToWallDate(date, delta);
  }
  let candidate = zonedTimeToUtc({ ...date, hour: anchorWall.hour, minute: anchorWall.minute, second: anchorWall.second }, timezone);
  if (candidate <= from) {
    date = addDaysToWallDate(date, recurrence === 'weekly' ? 7 : 1);
    candidate = zonedTimeToUtc({ ...date, hour: anchorWall.hour, minute: anchorWall.minute, second: anchorWall.second }, timezone);
  }
  return candidate;
}

// What the scheduler should do with a due row right now:
//   'send' — due and not too stale
//   'skip' — missed by more than the stale window; advance (recurring)
//            or retire (once) without sending, never burst
function missedRunDecision(row, now) {
  const sendAt = row.send_at instanceof Date ? row.send_at : new Date(row.send_at);
  const overdueMs = now.getTime() - sendAt.getTime();
  const limit = row.recurrence && row.recurrence !== 'once' ? MISSED_RECURRING_MS : MISSED_ONCE_MS;
  return overdueMs > limit ? 'skip' : 'send';
}

function parseColor(raw) {
  if (raw == null || raw === '') return null;
  const text = String(raw).trim();
  const match = /^#?([0-9a-fA-F]{6})$/.exec(text);
  if (!match) return undefined; // present but invalid
  return parseInt(match[1], 16);
}

// Validate + normalize dashboard input. `now` is injectable for tests.
// Returns { ok: true, value } where value.sendAt is the first/next run
// (UTC Date), or { ok: false, error } with a user-facing message.
// Recurring first runs in the past roll forward to the next occurrence
// (picking "daily 09:00" at 10:00 means tomorrow 09:00, not an error);
// a one-off in the past is an error — there is no next occurrence.
function validateScheduledInput(input = {}, { now = new Date() } = {}) {
  const channelId = String(input.channelId || '').trim();
  if (!/^\d{15,25}$/.test(channelId)) return { ok: false, error: 'Pick a channel to post in.' };

  const content = String(input.content || '').trim();
  const embedTitle = String(input.embedTitle || '').trim();
  const embedDescription = String(input.embedDescription || '').trim();
  if (content.length > CONTENT_MAX) return { ok: false, error: `Message text is too long (max ${CONTENT_MAX} characters).` };
  if (embedTitle.length > EMBED_TITLE_MAX) return { ok: false, error: `Embed title is too long (max ${EMBED_TITLE_MAX} characters).` };
  if (embedDescription.length > EMBED_DESCRIPTION_MAX) return { ok: false, error: `Embed description is too long (max ${EMBED_DESCRIPTION_MAX} characters).` };
  if (!content && !embedTitle && !embedDescription) {
    return { ok: false, error: 'Write a message, an embed title/description, or both.' };
  }
  const color = parseColor(input.embedColor);
  if (color === undefined) return { ok: false, error: 'Embed color must be a hex color like #5865F2.' };

  const recurrence = String(input.recurrence || 'once').trim().toLowerCase();
  if (!RECURRENCES.includes(recurrence)) return { ok: false, error: 'Repeat must be once, daily, or weekly.' };

  const timezone = String(input.timezone || 'UTC').trim() || 'UTC';
  if (!isValidTimeZone(timezone)) return { ok: false, error: `"${timezone}" is not a known timezone — use an IANA name like America/New_York.` };

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input.date || '').trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(String(input.time || '').trim());
  if (!dateMatch || !timeMatch) return { ok: false, error: 'Pick a date and time for the first run.' };
  const wall = {
    year: Number(dateMatch[1]), month: Number(dateMatch[2]), day: Number(dateMatch[3]),
    hour: Number(timeMatch[1]), minute: Number(timeMatch[2]), second: 0,
  };
  if (wall.month < 1 || wall.month > 12 || wall.day < 1 || wall.day > 31 || wall.hour > 23 || wall.minute > 59) {
    return { ok: false, error: 'That date/time is not valid.' };
  }
  const first = zonedTimeToUtc(wall, timezone);
  // Reject impossible calendar dates (Feb 31 rolls into March in Date.UTC
  // arithmetic inside zonedTimeToUtc — the local date must round-trip,
  // allowing the DST-gap shift which keeps the same local date).
  const roundTrip = zonedParts(first, timezone);
  if (roundTrip.year !== wall.year || roundTrip.month !== wall.month || roundTrip.day !== wall.day) {
    return { ok: false, error: 'That date does not exist.' };
  }

  let sendAt = first;
  if (sendAt <= now) {
    if (recurrence === 'once') return { ok: false, error: 'That time is in the past — pick a future date/time.' };
    sendAt = nextRunAfter({ recurrence, timezone, anchor: first }, now);
  }

  const embed = (embedTitle || embedDescription)
    ? {
      ...(embedTitle ? { title: embedTitle } : {}),
      ...(embedDescription ? { description: embedDescription } : {}),
      color: color ?? 0x5865f2,
    }
    : null;

  return {
    ok: true,
    value: {
      channelId,
      content: content || null,
      embedJson: embed ? JSON.stringify(embed) : null,
      recurrence,
      timezone,
      sendAt,
      localTime: `${String(wall.hour).padStart(2, '0')}:${String(wall.minute).padStart(2, '0')}`,
      localWeekday: new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay(),
    },
  };
}

// Local date/time strings for the dashboard edit form, in the row's own
// timezone (so editing shows the wall time the admin originally picked).
function localDateTime(date, timezone) {
  const p = zonedParts(date instanceof Date ? date : new Date(date), timezone || 'UTC');
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
  };
}

// --- DB CRUD (all guild-scoped; the dashboard gates with
// requireAuth + requireGuildAccess = Manage Guild before calling) ---

function normalizeRow(row) {
  if (!row) return null;
  return {
    ...row,
    recurrence: RECURRENCES.includes(row.recurrence) ? row.recurrence : 'once',
    timezone: row.timezone || 'UTC',
    paused: row.paused ? 1 : 0,
    embed: parseJsonObject(row.embed_json, null),
  };
}

async function listScheduled(guildId, limit = 100) {
  if (!db.isEnabled()) return [];
  const rows = await db.query(
    'SELECT * FROM scheduled_messages WHERE guild_id = ? AND sent = 0 ORDER BY paused ASC, send_at ASC LIMIT ?',
    [guildId, limit],
  ) || [];
  return rows.map(normalizeRow);
}

async function getScheduled(guildId, id) {
  if (!db.isEnabled()) return null;
  const rows = await db.query(
    'SELECT * FROM scheduled_messages WHERE id = ? AND guild_id = ?',
    [id, guildId],
  );
  return normalizeRow(rows?.[0] || null);
}

async function createScheduled(guildId, authorId, value) {
  const res = await db.query(
    `INSERT INTO scheduled_messages
       (guild_id, channel_id, author_id, content, embed_json, send_at, recurrence, timezone, local_time, local_weekday)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [guildId, value.channelId, authorId, value.content, value.embedJson, value.sendAt, value.recurrence, value.timezone, value.localTime, value.localWeekday],
  );
  return res?.insertId ?? null;
}

// Full-field edit of an unsent row. Resets retry/dead-letter state: an
// admin fixing a dead announcement (bad channel, missing perms) expects
// it to try again, not stay dead with new text.
async function updateScheduled(guildId, id, value) {
  const res = await db.query(
    `UPDATE scheduled_messages
        SET channel_id = ?, content = ?, embed_json = ?, send_at = ?,
            recurrence = ?, timezone = ?, local_time = ?, local_weekday = ?,
            attempts = 0, dead = 0,
            last_error = NULL, claimed_at = NULL
      WHERE id = ? AND guild_id = ? AND sent = 0`,
    [value.channelId, value.content, value.embedJson, value.sendAt, value.recurrence, value.timezone, value.localTime, value.localWeekday, id, guildId],
  );
  return (res?.affectedRows ?? 0) === 1;
}

async function deleteScheduled(guildId, id) {
  const res = await db.query(
    'DELETE FROM scheduled_messages WHERE id = ? AND guild_id = ? AND sent = 0',
    [id, guildId],
  );
  return (res?.affectedRows ?? 0) === 1;
}

// Pause/resume. Resuming a recurring row whose next run passed while
// paused advances it to the next future occurrence (the missed runs are
// skipped, not burst-sent); resuming a one-off keeps its send_at, so an
// overdue one-off fires on the next scheduler tick — resuming it is the
// admin explicitly asking for that.
async function setScheduledPaused(guildId, id, paused, { now = new Date() } = {}) {
  const row = await getScheduled(guildId, id);
  if (!row || row.sent) return null;
  let sendAt = row.send_at instanceof Date ? row.send_at : new Date(row.send_at);
  if (!paused && row.recurrence !== 'once' && sendAt <= now) {
    sendAt = nextRunAfter({ recurrence: row.recurrence, timezone: row.timezone, anchor: sendAt, localTime: row.local_time, localWeekday: row.local_weekday }, now);
  }
  const res = await db.query(
    'UPDATE scheduled_messages SET paused = ?, send_at = ?, claimed_at = NULL WHERE id = ? AND guild_id = ? AND sent = 0',
    [paused ? 1 : 0, sendAt, id, guildId],
  );
  if ((res?.affectedRows ?? 0) !== 1) return null;
  return { ...row, paused: paused ? 1 : 0, send_at: sendAt };
}

module.exports = {
  RECURRENCES,
  COMMON_TIMEZONES,
  MISSED_RECURRING_MS,
  MISSED_ONCE_MS,
  isValidTimeZone,
  zonedParts,
  zonedTimeToUtc,
  nextRunAfter,
  missedRunDecision,
  validateScheduledInput,
  localDateTime,
  normalizeRow,
  listScheduled,
  getScheduled,
  createScheduled,
  updateScheduled,
  deleteScheduled,
  setScheduledPaused,
};
