// JSON-backed warn store: { "<guildId>:<userId>": [ { reason, moderator, date } ] }
// in src/data/warns.json, mirrored to the MySQL `warns` table when the DB
// is up. JSON stays PRIMARY on purpose (reviewed for the 3.1.0 cleanup):
// the mirror already duplicates every JSON warn in MySQL, so switching
// reads to MySQL would need a one-time JSON import that double-counts
// mirrored rows (there is no unique key or import marker to dedupe on,
// and every shard would race the import on first boot); the mirror also
// wrote moderator_id NULL until now, so DB reads would lose the
// moderator the JSON list shows; and JSON keeps warns (and the warn
// threshold) working with MySQL down/unconfigured. The mirror now
// records the real moderator id, so a future migration starts from
// complete rows. Known cost of staying: two shards warning at the same
// instant can lose one JSON write (read-modify-write race) — the MySQL
// mirror row still lands, so the warn is not lost from the record.
const fs = require('fs');
const path = require('path');

const warnsPath = path.join(__dirname, '..', 'data', 'warns.json');

function readWarns() {
  try {
    if (!fs.existsSync(warnsPath)) return {};
    return JSON.parse(fs.readFileSync(warnsPath, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function writeWarns(data) {
  fs.mkdirSync(path.dirname(warnsPath), { recursive: true });
  fs.writeFileSync(warnsPath, JSON.stringify(data, null, 2));
}

function key(guildId, userId) {
  return `${guildId}:${userId}`;
}

function addWarn(guildId, userId, { reason, moderator, moderatorId }) {
  const data = readWarns();
  const k = key(guildId, userId);
  data[k] = data[k] || [];
  data[k].push({ reason, moderator, date: new Date().toISOString() });
  writeWarns(data);
  // Mirror to MySQL when available (JSON file stays the primary store, so
  // warns still work with no DB). Fire-and-forget — never blocks the command.
  // moderator_id is the moderator's Discord id: callers pass moderatorId,
  // automod passes the bot's id as `moderator` itself. A bare tag (the
  // /warn display name) is not an id and must not land in moderator_id.
  try {
    const db = require('./database');
    const mirrorModeratorId = moderatorId || (/^\d{17,20}$/.test(String(moderator || '')) ? String(moderator) : null);
    db.query(
      'INSERT INTO warns (guild_id, user_id, moderator_id, reason) VALUES (?, ?, ?, ?)',
      [guildId, userId, mirrorModeratorId, reason],
    );
    db.incrementWarns(guildId, userId);
  } catch {}
  return data[k];
}

function getWarns(guildId, userId) {
  return readWarns()[key(guildId, userId)] || [];
}

module.exports = { addWarn, getWarns };
