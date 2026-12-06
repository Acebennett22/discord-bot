// Shared JSON-column normalization (2.0.0, H-01).
//
// mysql2 returns MySQL JSON columns already parsed as JS values, so a blind
// JSON.parse() on them throws — and the ubiquitous `catch { return [] / {} }`
// then silently substitutes empty data. That is the same flaw that lost poll
// votes (fixed in 1.17.0) and silently broke lotteries, crates, level-role
// rewards, automod exemptions, applications, embeds, playlists, wordle,
// trivia, sticky roles, and more. Every read of a JSON column must go
// through these helpers: an already-parsed value is used as-is, a JSON
// string parses, anything else falls back. Same defensive style as
// normalizePingRoleIds (1.16.21) and the 1.17.0 poll fix in polls.js.
function parseJsonArray(value, fallback = []) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : fallback; } catch { return fallback; }
  }
  return fallback;
}

function parseJsonObject(value, fallback = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback; } catch { return fallback; }
  }
  return fallback;
}

// Generic form: return the value as-is when it is already an object/array,
// else parse a string, else the fallback. Use when the column may hold
// either shape.
function parseJsonColumn(value, fallback = null) {
  if (value !== null && typeof value === 'object') return value;
  if (typeof value === 'string' && value.trim()) {
    try { return JSON.parse(value); } catch { return fallback; }
  }
  return fallback;
}

module.exports = { parseJsonArray, parseJsonObject, parseJsonColumn };
