// Polls: button voting for new polls (1.17.1) — one vote per user, live
// tally stored in MySQL. The embed AND the buttons are re-rendered on
// every vote. Old reaction polls (1️⃣–5️⃣) still vote by reaction through
// src/events/pollReactions.js, which is kept as-is.
// Poll results chart (1.8.1): when a poll ends, a canvas bar chart is
// drawn (node-canvas is installed — same dependency as the welcome cards)
// and attached to the results message; final tallies are stored in
// polls.final_counts so results survive restarts.
const { EmbedBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./database');

let createCanvas = null;
let canvasAvailable = false;
try {
  ({ createCanvas } = require('canvas'));
  canvasAvailable = true;
} catch { canvasAvailable = false; }

const NUMBER_EMOJIS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣'];

// 1.17.0: mysql2 already parses JSON columns into arrays/objects, so a
// blind JSON.parse() throws on the parsed value — and the catch below
// used to wipe the data. That is exactly how poll votes were silently
// lost: options reset to [], so the vote handler's `idx >= options.length`
// guard dropped every vote before it saved. Accept both shapes: a JSON
// string parses, an already-parsed value is used as-is, anything else
// falls back. Same defensive style as normalizePingRoleIds (1.16.21).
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

function tallyVotes(votes, optionCount) {
  const counts = Array(optionCount).fill(0);
  for (const idx of Object.values(votes || {})) {
    if (Number.isInteger(idx) && idx >= 0 && idx < optionCount) counts[idx]++;
  }
  return counts;
}

function pollEmbed(poll, counts, useButtons = false) {
  const options = poll.options;
  const total = counts.reduce((a, b) => a + b, 0);
  const lines = options.map((opt, i) => {
    const n = counts[i];
    const pct = total ? Math.round((n / total) * 100) : 0;
    const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
    return `${NUMBER_EMOJIS[i]} **${opt}** — ${n} vote${n === 1 ? '' : 's'} (${pct}%)\n${bar}`;
  });
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`📊 ${poll.question}`)
    .setDescription(lines.join('\n\n'))
    .setFooter({ text: poll.ended ? `Poll ended • ${total} total vote${total === 1 ? '' : 's'}` : `Poll • ${total} total vote${total === 1 ? '' : 's'} • ${useButtons ? 'Click a button below to vote' : 'React to vote'}` })
    .setTimestamp(poll.ends_at ? new Date(poll.ends_at) : new Date());
  return embed;
}

// Button voting (1.17.1): one ActionRow, one button per option. The label
// carries the option text AND the live count (e.g. `PC — 7`); Discord caps
// button labels at 80 characters, so long option text is truncated to fit.
// All buttons share one style (Secondary) — per-user highlighting isn't
// possible, components are the same for everyone. Buttons are disabled
// once the poll ends.
const MAX_BUTTON_LABEL = 80;
function pollVoteRow(poll, counts) {
  const row = new ActionRowBuilder();
  poll.options.forEach((opt, i) => {
    const count = counts[i] || 0;
    const suffix = ` — ${count}`;
    const label = `${String(opt).slice(0, MAX_BUTTON_LABEL - suffix.length)}${suffix}`;
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`poll_vote:${poll.message_id}:${i}`)
        .setLabel(label)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!!poll.ended),
    );
  });
  return row;
}

async function getPollByMessage(messageId) {
  if (!db.isEnabled()) return null;
  const rows = await db.query('SELECT * FROM polls WHERE message_id = ?', [messageId]);
  if (!rows?.length) return null;
  const poll = rows[0];
  poll.options = parseJsonArray(poll.options);
  poll.votes = parseJsonObject(poll.votes);
  // Button polls (1.17.1) carry a `buttons` flag; old reaction polls have
  // 0, and rows from a database not yet migrated have no column at all.
  poll.buttons = poll.buttons === 1 || poll.buttons === true;
  return poll;
}

async function saveVotes(poll) {
  await db.query('UPDATE polls SET votes = ? WHERE id = ?', [JSON.stringify(poll.votes), poll.id]);
}

// Atomic single-vote writes (code-review finding M-11): voting used to be
// read-modify-write through saveVotes — load the whole votes JSON, change
// one entry, save it back — so two votes landing at the same instant could
// lose one. These update just that user's entry in a single statement
// (JSON_SET adds or replaces the key, JSON_REMOVE drops it), so concurrent
// votes can't clobber each other. The caller's in-memory poll is stale
// after this — re-read the poll before rendering a tally. saveVotes stays
// for the reaction handler, which still does read-modify-write.
async function setVote(poll, userId, idx) {
  await db.query(
    'UPDATE polls SET votes = JSON_SET(COALESCE(votes, ?), ?, ?) WHERE id = ?',
    ['{}', `$.\"${userId}\"`, idx, poll.id],
  );
}

async function removeVote(poll, userId) {
  await db.query(
    'UPDATE polls SET votes = JSON_REMOVE(COALESCE(votes, ?), ?) WHERE id = ?',
    ['{}', `$.\"${userId}\"`, poll.id],
  );
}

async function refreshPollMessage(client, poll) {
  try {
    const channel = await client.channels.fetch(poll.channel_id).catch(() => null);
    if (!channel?.isTextBased()) return;
    const msg = await channel.messages.fetch(poll.message_id).catch(() => null);
    if (!msg) return;
    const counts = tallyVotes(poll.votes, poll.options.length);
    const edit = { embeds: [pollEmbed(poll, counts, !!poll.buttons)] };
    if (poll.buttons) edit.components = [pollVoteRow(poll, counts)];
    await msg.edit(edit).catch(() => {});
  } catch {}
}

async function endPoll(client, poll) {
  if (poll.ended) return poll;
  await db.query('UPDATE polls SET ended = 1 WHERE id = ?', [poll.id]);
  poll.ended = true;
  const counts = tallyVotes(poll.votes, poll.options.length);
  const top = Math.max(...counts, 0);
  const winners = poll.options.filter((_, i) => counts[i] === top && top > 0);
  // Store final tallies so results survive restarts (column added 1.8.1;
  // the UPDATE is best-effort on databases not yet migrated).
  await db.query('UPDATE polls SET final_counts = ? WHERE id = ?', [JSON.stringify(counts), poll.id]).catch(() => {});
  try {
    const channel = await client.channels.fetch(poll.channel_id).catch(() => null);
    if (channel?.isTextBased()) {
      const msg = await channel.messages.fetch(poll.message_id).catch(() => null);
      if (msg) {
        const edit = { embeds: [pollEmbed(poll, counts, !!poll.buttons)] };
        // Button polls: disable the vote buttons so no more votes can come
        // in. Reaction polls have no components to disable.
        if (poll.buttons) edit.components = [pollVoteRow(poll, counts)];
        await msg.edit(edit).catch(() => {});
        await msg.reactions.removeAll().catch(() => {});
      }
      const chart = generatePollChart(poll, counts);
      const files = chart ? [new AttachmentBuilder(chart, { name: 'poll-results.png' })] : [];
      const resultsEmbed = new EmbedBuilder().setColor(0x57f287).setTitle(`📊 Poll ended: ${poll.question}`)
        .setDescription(winners.length ? `🏆 **Winner:** ${winners.join(', ')} (${top} vote${top === 1 ? '' : 's'})` : 'No votes were cast.');
      if (chart) resultsEmbed.setImage('attachment://poll-results.png');
      await channel.send({ embeds: [resultsEmbed], files }).catch(() => {});
    }
  } catch {}
  return poll;
}

// Canvas bar chart: one bar per option (count + percentage). Returns a PNG
// Buffer, or null when canvas is unavailable (the text bars in the embed
// still show the results).
function generatePollChart(poll, counts) {
  if (!canvasAvailable) return null;
  const total = counts.reduce((a, b) => a + b, 0);
  const max = Math.max(...counts, 1);
  const rowH = 52;
  const width = 700;
  const height = 70 + counts.length * rowH;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1e1f22';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText(poll.question.slice(0, 60), 24, 38);
  const colors = ['#5865f2', '#57f287', '#fee75c', '#ed4245', '#eb459e'];
  poll.options.forEach((opt, i) => {
    const y = 70 + i * rowH;
    const n = counts[i];
    const pct = total ? Math.round((n / total) * 100) : 0;
    ctx.fillStyle = '#d7d7e0';
    ctx.font = '18px sans-serif';
    ctx.fillText(`${NUMBER_EMOJIS[i]} ${opt.slice(0, 34)}`, 24, y + 8);
    ctx.fillStyle = '#2f3136';
    ctx.fillRect(24, y + 14, width - 150, 20);
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(24, y + 14, Math.max(2, ((width - 150) * n) / max), 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`${n} (${pct}%)`, width - 118, y + 31);
  });
  return canvas.toBuffer('image/png');
}

module.exports = { NUMBER_EMOJIS, tallyVotes, pollEmbed, pollVoteRow, getPollByMessage, saveVotes, setVote, removeVote, refreshPollMessage, endPoll, generatePollChart, canvasAvailable, parseJsonArray, parseJsonObject };
