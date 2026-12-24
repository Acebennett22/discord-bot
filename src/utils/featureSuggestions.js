// Feature suggestions for Oracle Raven itself (2.2.31) — distinct from
// the per-server /suggest system (src/utils/suggestions.js), which is
// ideas for one server. These are ideas for the BOT:
//   - submitted from the dashboard /suggest page (logged-in users only,
//     Discord OAuth or a local account) or /suggest feature in a server
//   - automatically posted as a voting embed to EVERY server where the
//     bot is present and a suggestions channel is configured
//     (guild_settings.suggestion_channel_id, the same channel the
//     per-server system uses) — 3.1.0 fan-out, no server pick anymore.
//     Each posted message is tracked in feature_suggestion_posts so
//     vote counts/status sync every embed and the buttons come off
//     everywhere when an idea is added/declined.
//   - voted on with 👍/👎 buttons in Discord and on the dashboard
//     (one vote per user, toggle/change, counts recalculated from
//     feature_suggestion_votes so they can never drift)
//   - triaged by staff on /staff/suggestions:
//     new -> reviewed -> planned -> added, or declined
// Everything in MySQL: feature_suggestions + feature_suggestion_votes
// + feature_suggestion_posts. Per-server post/edit failures (missing
// permissions, deleted channel/message, bot removed) are always
// graceful — a submission or vote never fails because one server's
// copy could not be posted or refreshed.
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
  if (s.guild_name) embed.addFields({ name: 'Submitted from', value: s.guild_name, inline: true });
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

// --- Fan-out to every configured server (3.1.0) ---------------------------
//
// The orchestration is transport-injected so it is unit-testable with
// stub guilds and shared by the bot (discord.js) and the dashboard
// (REST): callers supply `send(target, suggestion) -> messageId` and
// `edit(post, suggestion)`, both allowed to throw per server.
//
// Backfill policy for suggestions that predate fan-out: the legacy
// single post (feature_suggestions.channel_id/message_id) is migrated
// into feature_suggestion_posts by the DB self-heal, and on the next
// vote/status sync a still-votable suggestion is posted to any
// configured server that has no copy yet. Added/declined suggestions
// are never newly posted — their existing copies only get synced
// (buttons removed). A copy whose message was deleted is forgotten on
// sync failure (unknown-message only) so the next sync re-posts it
// while the idea is still votable.

// Every guild with a suggestions channel configured. Rows can outlive
// the bot's membership (guild_settings is kept when the bot leaves), so
// presence is proven by the send itself: a server the bot left simply
// fails its post gracefully. The dashboard additionally intersects with
// the bot's live guild list when Discord answers that lookup.
async function getConfiguredSuggestionTargets() {
  if (!db.isEnabled()) return [];
  const rows = await db.query(
    `SELECT guild_id, suggestion_channel_id AS channel_id
       FROM guild_settings
      WHERE suggestion_channel_id IS NOT NULL AND suggestion_channel_id <> ''`,
  ) || [];
  return rows.map((r) => ({ guildId: r.guild_id, channelId: r.channel_id }));
}

async function getFeatureSuggestionPosts(suggestionId) {
  if (!db.isEnabled()) return [];
  const rows = await db.query(
    'SELECT suggestion_id, guild_id, channel_id, message_id FROM feature_suggestion_posts WHERE suggestion_id = ?',
    [suggestionId],
  ) || [];
  return rows.map((r) => ({
    suggestionId: r.suggestion_id, guildId: r.guild_id, channelId: r.channel_id, messageId: r.message_id,
  }));
}

async function recordFeatureSuggestionPost(suggestionId, guildId, channelId, messageId) {
  await db.query(
    `INSERT INTO feature_suggestion_posts (suggestion_id, guild_id, channel_id, message_id)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE channel_id = VALUES(channel_id), message_id = VALUES(message_id)`,
    [suggestionId, guildId, channelId, messageId],
  );
}

async function forgetFeatureSuggestionPost(suggestionId, guildId) {
  await db.query(
    'DELETE FROM feature_suggestion_posts WHERE suggestion_id = ? AND guild_id = ?',
    [suggestionId, guildId],
  );
}

// Post the voting embed to each target that has no copy yet. Never
// throws: returns { posted: [{guildId, channelId, messageId}],
// failed: [{guildId, channelId, error}] }.
async function fanOutFeatureSuggestion(suggestion, { targets, existingPosts = [], send, recordPost }) {
  const have = new Set(existingPosts.map((p) => String(p.guildId)));
  const posted = [];
  const failed = [];
  for (const target of targets || []) {
    if (have.has(String(target.guildId))) continue;
    try {
      const messageId = await send(target, suggestion);
      if (!messageId) throw new Error('send returned no message id');
      if (recordPost) await recordPost(suggestion.id, target.guildId, target.channelId, messageId);
      posted.push({ guildId: target.guildId, channelId: target.channelId, messageId });
    } catch (err) {
      failed.push({ guildId: target.guildId, channelId: target.channelId, error: err?.message || String(err) });
    }
  }
  return { posted, failed };
}

// Refresh every posted copy (counts/status/buttons). Never throws:
// returns { synced: [post], failed: [{post, error, unknownMessage}] }.
// unknownMessage marks a deleted message (Discord 10008 / HTTP 404) so
// the caller can forget that post row and let the next sync re-post.
async function syncFeatureSuggestionPosts(suggestion, { posts, edit }) {
  const synced = [];
  const failed = [];
  for (const post of posts || []) {
    try {
      await edit(post, suggestion);
      synced.push(post);
    } catch (err) {
      const code = err?.code ?? err?.response?.data?.code;
      const status = err?.status ?? err?.response?.status;
      failed.push({
        post,
        error: err?.response?.data?.message || err?.message || String(err),
        unknownMessage: code === 10008 || status === 404,
      });
    }
  }
  return { synced, failed };
}

// Full sync used after votes and staff status changes, over any
// transport: backfill missing copies while the idea is votable, edit
// every copy, forget deleted copies. `targets`/`posts` default to the
// DB; tests inject them. Never throws.
async function syncFeatureSuggestionEverywhere(suggestion, { send, edit, targets, posts } = {}) {
  const result = { posted: [], postFailed: [], synced: [], syncFailed: [] };
  if (!suggestion) return result;
  try {
    let currentPosts = posts ?? await getFeatureSuggestionPosts(suggestion.id);
    // Legacy single-post rows that somehow missed the migration still
    // sync (and are recorded so fan-out does not double-post there).
    if (suggestion.guild_id && suggestion.channel_id && suggestion.message_id
      && !currentPosts.some((p) => String(p.guildId) === String(suggestion.guild_id))) {
      const legacy = {
        suggestionId: suggestion.id, guildId: suggestion.guild_id,
        channelId: suggestion.channel_id, messageId: suggestion.message_id,
      };
      currentPosts = [...currentPosts, legacy];
      await recordFeatureSuggestionPost(legacy.suggestionId, legacy.guildId, legacy.channelId, legacy.messageId).catch(() => {});
    }
    if (send && VOTABLE_STATUSES.has(suggestion.status)) {
      const allTargets = targets ?? await getConfiguredSuggestionTargets();
      const fan = await fanOutFeatureSuggestion(suggestion, {
        targets: allTargets,
        existingPosts: currentPosts,
        send,
        recordPost: recordFeatureSuggestionPost,
      });
      result.posted = fan.posted;
      result.postFailed = fan.failed;
      currentPosts = [...currentPosts, ...fan.posted.map((p) => ({ suggestionId: suggestion.id, ...p }))];
    }
    if (edit) {
      const sync = await syncFeatureSuggestionPosts(suggestion, { posts: currentPosts, edit });
      result.synced = sync.synced;
      result.syncFailed = sync.failed;
      for (const failure of sync.failed) {
        if (failure.unknownMessage) {
          await forgetFeatureSuggestionPost(suggestion.id, failure.post.guildId).catch(() => {});
        }
      }
    }
  } catch (err) {
    console.warn('[feature-suggestions] fan-out sync failed:', err?.message || err);
  }
  return result;
}

// --- Bot transport (discord.js) -------------------------------------------
// Posting/editing by channel id over REST works for guilds on other
// shards too (the gateway cache only holds this shard's guilds), so
// fan-out is not limited to the shard that received the submission.
async function botSendFeaturePost(client, target, suggestion) {
  const channel = await client.channels.fetch(target.channelId).catch(() => null);
  if (!channel?.isTextBased()) throw new Error('suggestions channel not found or not text-based');
  const sent = await channel.send({
    embeds: [featureEmbed(suggestion)],
    components: featureComponents(suggestion),
  });
  return sent.id;
}

async function botEditFeaturePost(client, post, suggestion) {
  const channel = await client.channels.fetch(post.channelId).catch(() => null);
  if (!channel?.isTextBased()) throw new Error('suggestions channel not found or not text-based');
  const message = await channel.messages.fetch(post.messageId);
  await message.edit({
    embeds: [featureEmbed(suggestion)],
    components: featureComponents(suggestion),
  });
}

// Post a fresh submission to every configured server. Returns the
// fan-out result; submission success never depends on it.
async function postFeatureSuggestionToAll(client, suggestion) {
  const targets = await getConfiguredSuggestionTargets();
  return fanOutFeatureSuggestion(suggestion, {
    targets,
    existingPosts: [],
    send: (target, s) => botSendFeaturePost(client, target, s),
    recordPost: recordFeatureSuggestionPost,
  });
}

async function syncFeatureEmbeds(client, suggestion) {
  return syncFeatureSuggestionEverywhere(suggestion, {
    send: (target, s) => botSendFeaturePost(client, target, s),
    edit: (post, s) => botEditFeaturePost(client, post, s),
  });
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
  getConfiguredSuggestionTargets,
  getFeatureSuggestionPosts,
  recordFeatureSuggestionPost,
  forgetFeatureSuggestionPost,
  fanOutFeatureSuggestion,
  syncFeatureSuggestionPosts,
  syncFeatureSuggestionEverywhere,
  postFeatureSuggestionToAll,
  syncFeatureEmbeds,
};
