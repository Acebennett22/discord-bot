// Per-user + per-guild command rate limits (public hosting abuse guard).
// In-memory sliding windows, per shard process — a user lives on one
// guild/shard at a time for guild commands, and DM abuse is capped per
// process, which is plenty for a spam brake (Discord's own API limits
// are the hard ceiling). Owner is exempt (dispatcher checks before
// calling). Config: config.rateLimits { userPerMinute, guildPerMinute,
// burstPer10Seconds } — all optional, sane defaults below.
const config = require('./config');

const DEFAULTS = {
  userPerMinute: 30,
  guildPerMinute: 120,
  burstPer10Seconds: 10,
};

function limits() {
  const cfg = config.rateLimits || {};
  const pick = (key) => {
    const n = Number(cfg[key]);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULTS[key];
  };
  return {
    userPerMinute: pick('userPerMinute'),
    guildPerMinute: pick('guildPerMinute'),
    burstPer10Seconds: pick('burstPer10Seconds'),
  };
}

// key -> [epoch ms, ...] inside the longest window (60s).
const windows = new Map();
const MAX_KEYS = 50_000;

function prune(key, now) {
  const times = (windows.get(key) || []).filter((t) => now - t < 60_000);
  if (times.length) windows.set(key, times);
  else windows.delete(key);
  return times;
}

// Returns { ok: true } or { ok: false, retryAfterSeconds, scope }.
// Records the attempt only when allowed, so a spammer doesn't extend
// their own window forever by hammering.
function checkCommandRateLimit({ userId, guildId } = {}, now = Date.now()) {
  const lim = limits();
  const userKey = userId ? `u:${userId}` : null;
  const guildKey = guildId ? `g:${guildId}` : null;
  const userTimes = userKey ? prune(userKey, now) : [];
  const guildTimes = guildKey ? prune(guildKey, now) : [];

  const burst = userTimes.filter((t) => now - t < 10_000);
  if (burst.length >= lim.burstPer10Seconds) {
    return { ok: false, scope: 'burst', retryAfterSeconds: Math.max(1, Math.ceil((burst[0] + 10_000 - now) / 1000)) };
  }
  if (userTimes.length >= lim.userPerMinute) {
    return { ok: false, scope: 'user', retryAfterSeconds: Math.max(1, Math.ceil((userTimes[0] + 60_000 - now) / 1000)) };
  }
  if (guildTimes.length >= lim.guildPerMinute) {
    return { ok: false, scope: 'guild', retryAfterSeconds: Math.max(1, Math.ceil((guildTimes[0] + 60_000 - now) / 1000)) };
  }

  if (windows.size > MAX_KEYS) windows.clear(); // pathological churn; reset rather than grow unbounded
  if (userKey) { userTimes.push(now); windows.set(userKey, userTimes); }
  if (guildKey) { guildTimes.push(now); windows.set(guildKey, guildTimes); }
  return { ok: true };
}

function resetRateLimits() { windows.clear(); }

module.exports = { checkCommandRateLimit, resetRateLimits, limits, DEFAULTS };
