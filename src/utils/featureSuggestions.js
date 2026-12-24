// Feature suggestions for Oracle Raven itself (2.2.31) — distinct from
// the per-server /suggest system (src/utils/suggestions.js), which is
// ideas for one server. These are ideas for the BOT:
//   - submitted from the dashboard /suggest page (logged-in users only,
//     Discord OAuth or a local account) or /suggest feature in a server
//   - optionally posted as a voting embed to a server's configured
//     suggestions channel (guild_settings.suggestion_channel_id, the
//     same channel the per-server system uses)
//   - voted on with 👍/👎 buttons in Discord and on the dashboard
//     (one vote per user, toggle/change, counts recalculated from
//     feature_suggestion_votes so they can never drift)
//   - triaged by staff on /staff/suggestions:
//     new -> reviewed -> planned -> added, or declined
// Everything in MySQL: feature_suggestions + feature_suggestion_votes.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./database');

const SUGGESTION_CATEGORIES = [
  ['command', 'Slash command'],
  ['dashboard', 'Dashboard'],
  ['music', 'Music'],
  ['moderation', 'Moderation'],
  ['fun', 'Fun / games'],
  ['other', 'Other'],
];

const SUGGESTION_STATUSES = ['new', 'reviewed', 'planned', 'added', 'declined'];
const STATUS_LABEL = {
  new: '🆕 New',
  reviewed: '👀 Reviewed',
  planned: '🗓️ Planned',
  added: '🚀 Added',
  declined: '❌ Declined',
};
const STATUS_COLOR = {
  new: 0x5865f2,
  reviewed: 0xfaa81a,
  planned: 0xfee75c,
  added: 0x57f287,
  declined: 0xed4245,
};
// Voting stays open while an idea is live; added/declined are final.
const VOTABLE_STATUSES = new Set(['new', 'reviewed', 'planned']);

const TITLE_MIN = 3;
const TITLE_MAX = 120;
const DESCRIPTION_MIN = 10;
const DESCRIPTION_MAX = 2000;

// Validate + normalize a submission. Returns { ok: true, value } with
// trimmed fields, or { ok: false, error } with a user-facing message.
// Lengths are rejected, not silently truncated, so nothing the user
// wrote is quietly dropped.
function validateSuggestion(input = {}) {
  const title = String(input.title || '').trim();
  const description = String(input.description || '').trim();
  const category = String(input.category || 'other').trim().toLowerCase();

  if (!SUGGESTION_CATEGORIES.some(([value]) => value === category)) {
    return { ok: false, error: `Pick a category: ${SUGGESTION_CATEGORIES.map(([value]) => value).join(', ')}.` };
  }
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    return { ok: false, error: `Give it a short title (${TITLE_MIN}–${TITLE_MAX} characters).` };
  }
  if (description.length < DESCRIPTION_MIN || description.length > DESCRIPTION_MAX) {
    return { ok: false, error: `Tell us a bit more about the idea (${DESCRIPTION_MIN}–${DESCRIPTION_MAX} characters).` };
  }
  return { ok: true, value: { title, description, category } };
}

function categoryLabel(category) {
  const found = SUGGESTION_CATEGORIES.find(([value]) => value === category);
  return found ? found[1] : 'Other';
}

async function getFeatureSuggestion(id) {
  if (!db.isEnabled()) return null;
  const rows = await db.query('SELECT * FROM feature_suggestions WHERE id = ?', [id]);
  return rows?.[0] || null;
}

// submitterId is a Discord id, or local:<id> for a local dashboard
// account (same actor shape as staff_audit). guildId/guildName are set
// when the idea is associated with a server (posted there for voting).
async function createFeatureSuggestion({ submitterId, submitterName, category, title, description, guildId = null, guildName = null }) {
  const res = await db.query(
    `INSERT INTO feature_suggestions
       (submitter_id, submitter_name, category, title, description, guild_id, guild_name)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [submitterId, submitterName, category, title, description, guildId, guildName],
  );
  return res?.insertId ?? null;
}

function featureEmbed(s) {
  const submitter = /^\d+$/.test(String(s.submitter_id))
    ? `<@${s.submitter_id}>`
    : s.submitter_name;
  const embed = new EmbedBuilder()
    .setColor(STATUS_COLOR[s.status] ?? 0x5865f2)
    .setTitle(`💡 Feature idea: ${s.title}`)
    .setDescription(String(s.description).slice(0, 4000))
    .addFields(
      { name: 'Suggested by', value: submitter, inline: true },
      { name: 'Category', value: categoryLabel(s.category), inline: true },
      { name: 'Status', value: STATUS_LABEL[s.status] || s.status, inline: true },
      { name: 'Votes', value: `👍 ${s.votes_up || 0} · 👎 ${s.votes_down || 0}`, inline: true },
    )
    .setFooter({ text: `Feature suggestion #${s.id} • Oracle Raven — vote below or on the dashboard` })
    .setTimestamp(s.created_at ? new Date(s.created_at) : new Date());
  if (s.guild_name) embed.addFields({ name: 'Server', value: s.guild_name, inline: true });
  return embed;
}

function featureVoteRow(suggestionId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`feature_up:${suggestionId}`).setEmoji('👍').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`feature_down:${suggestionId}`).setEmoji('👎').setStyle(ButtonStyle.Secondary),
  );
}

// Components for a posted embed: vote buttons while the idea is live,
// none once it is added/declined.
function featureComponents(s) {
  return VOTABLE_STATUSES.has(s.status) ? [featureVoteRow(s.id)] : [];
}

// The vote transition, pure so it is unit-testable without MySQL:
// voting the same way again removes the vote (toggle -> null), voting
// the other way (or first time) sets it.
function nextVote(existingVote, vote) {
  return existingVote === vote ? null : vote;
}

// One vote per user; voting the same way again removes the vote
// (toggle), voting the other way switches it. voterId is a Discord id
// or local:<id>. Counts are recalculated from the votes table.
async function castFeatureVote(suggestionId, voterId, vote) {
  if (!['up', 'down'].includes(vote)) return { ok: false, error: 'Unknown vote.' };
  const s = await getFeatureSuggestion(suggestionId);
  if (!s) return { ok: false, error: 'That feature suggestion no longer exists.' };
  if (!VOTABLE_STATUSES.has(s.status)) {
    return { ok: false, error: `Voting is closed — that idea was ${s.status}.` };
  }
  const existing = await db.query(
    'SELECT vote FROM feature_suggestion_votes WHERE suggestion_id = ? AND user_id = ?',
    [suggestionId, voterId],
  );
  const myVote = nextVote(existing?.[0]?.vote ?? null, vote);
  if (myVote === null) {
    await db.query(
      'DELETE FROM feature_suggestion_votes WHERE suggestion_id = ? AND user_id = ?',
      [suggestionId, voterId],
    );
  } else {
    await db.query(
      `INSERT INTO feature_suggestion_votes (suggestion_id, user_id, vote) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE vote = VALUES(vote)`,
      [suggestionId, voterId, vote],
    );
  }
  const counts = await db.query(
    "SELECT SUM(vote = 'up') AS up, SUM(vote = 'down') AS down FROM feature_suggestion_votes WHERE suggestion_id = ?",
    [suggestionId],
  );
  const up = Number(counts?.[0]?.up || 0);
  const down = Number(counts?.[0]?.down || 0);
  await db.query('UPDATE feature_suggestions SET votes_up = ?, votes_down = ? WHERE id = ?', [up, down, suggestionId]);
  return { ok: true, up, down, myVote, suggestion: { ...s, votes_up: up, votes_down: down } };
}

// Refresh the Discord embed (counts/status/buttons) after a vote or a
// staff status change. Best effort: a deleted message or missing
// permissions never fail the caller. `guild` is a discord.js Guild.
async function syncFeatureEmbed(guild, suggestion) {
  if (!guild || !suggestion.channel_id || !suggestion.message_id) return;
  const channel = guild.channels.cache.get(suggestion.channel_id)
    || await guild.channels.fetch(suggestion.channel_id).catch(() => null);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(suggestion.message_id).catch(() => null);
  if (!message) return;
  await message.edit({
    embeds: [featureEmbed(suggestion)],
    components: featureComponents(suggestion),
  }).catch(() => {});
}

module.exports = {
  SUGGESTION_CATEGORIES,
  SUGGESTION_STATUSES,
  STATUS_LABEL,
  STATUS_COLOR,
  VOTABLE_STATUSES,
  TITLE_MIN,
  TITLE_MAX,
  DESCRIPTION_MIN,
  DESCRIPTION_MAX,
  validateSuggestion,
  categoryLabel,
  getFeatureSuggestion,
  createFeatureSuggestion,
  featureEmbed,
  featureVoteRow,
  featureComponents,
  nextVote,
  castFeatureVote,
  syncFeatureEmbed,
};
