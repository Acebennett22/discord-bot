// Changelog announcements (2.0.0). On startup, for each guild, if the
// running version differs from the guild's last posted version and a
// changelog channel is configured (dashboard 📋 Log Channels tab,
// "Changelog channel", guild_settings.changelog_channel_id), the bot posts
// a short embed summarizing that version's CHANGELOG.md entry — a few
// lines of the key changes, never the full text — and then records the
// posted version (guild_settings.last_changelog_version) so it posts once
// per version per guild. Nothing is posted when no channel is configured,
// when the version already matches, or when there is no changelog entry
// for the running version.
//
// Robustness: a missing/deleted channel, missing permissions, or a failed
// send is logged and skipped without breaking startup (hooked via safeStart
// in src/events/premiumReady.js). A failed post does NOT record the version,
// so the next startup retries it.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { loadChangelog } = require('./changelog');
const guildSettings = require('./guildSettings');

// Embed budget: at most 5 short lines, whole description under ~1000 chars.
const MAX_LINES = 5;
const MAX_LINE_CHARS = 180;
const MAX_DESCRIPTION_CHARS = 1000;
const EMBED_COLOR = 0x5865f2;
// Sections that are not change summaries (deploy instructions, etc.).
const SKIPPED_SECTIONS = new Set(['deploy notes']);

function stripBold(text) {
  return String(text || '').replace(/\*\*/g, '');
}

// First sentence of a bullet's body: ends at the first ". " / "! " / "? "
// or at an em-dash separator (" — "), which changelog bullets use to split
// a one-line summary from the detail that follows. Version numbers such as
// 1.17.0 do not end a sentence (the period is not followed by a space).
function firstSentence(text) {
  const clean = stripBold(text).trim();
  const end = /[.!?](?:\s|$)| — /.exec(clean);
  if (!end) return clean;
  const cut = end[0] === ' — ' ? end.index : end.index + 1;
  return clean.slice(0, cut).trim();
}

// One bullet -> { label, sentence }. The label is the bullet's leading area
// phrase: a bold prefix ("**Backup integrity** ...") when present, else the
// text before the "(x.y.z, ...)" reference tag most bullets carry
// ("Backup integrity (2.0.0, C-01, M-18). ..."). Without either, the
// section title is used as the label by the caller.
function summarizeBullet(item) {
  let text = String(item || '').trim();
  let label = null;
  const boldMatch = /^\*\*(.+?)\*\*\s*\.?\s*/.exec(text);
  if (boldMatch) {
    label = boldMatch[1].trim();
    text = text.slice(boldMatch[0].length);
  } else {
    const tagMatch = /^(.+?)\s*\(\d+\.\d+\.\d+(?:,[^)]*)?\)\s*\.?\s*/.exec(text);
    if (tagMatch) {
      label = tagMatch[1].trim();
      text = text.slice(tagMatch[0].length);
    } else {
      // No reference tag: some bullets lead with "<area> are/is now …"
      // ("Database backup downloads … are now owner-only …") — take the
      // area phrase as the label and drop it (plus the verb) from the
      // sentence, which is then re-capitalized by the caller.
      const nowMatch = /^(.+?)\s+(?:are|is)\s+now\b/.exec(text);
      if (nowMatch) {
        // Drop parentheticals (e.g. route paths) from the label candidate.
        const rawLabel = nowMatch[1].replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
        if (rawLabel.length > 0 && rawLabel.length <= 80) {
          label = rawLabel;
          text = text.slice(nowMatch[0].length);
        }
      }
    }
  }
  return { label, sentence: firstSentence(text) };
}

// Truncate a line at the limit, breaking at the last space so words are
// never cut in half.
function truncateLine(line) {
  if (line.length <= MAX_LINE_CHARS) return line;
  const cut = line.slice(0, MAX_LINE_CHARS - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function truncateDescription(description) {
  if (description.length <= MAX_DESCRIPTION_CHARS) return description;
  const cut = description.slice(0, MAX_DESCRIPTION_CHARS - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
// "**Label** — first sentence", up to MAX_LINES lines (sections in file
// order, up to 2 bullets per section first — see below), each line capped
// at MAX_LINE_CHARS, whole description capped at MAX_DESCRIPTION_CHARS.
// Two passes so a big section (e.g. Fixed with 11 bullets) cannot crowd
// out the other sections: first bullet of every section, then second
// bullets until the line budget is spent.
function summarizeEntry(entry) {
  const sections = (entry.sections || []).filter((s) => !SKIPPED_SECTIONS.has(String(s.title || '').toLowerCase()));
  const lines = [];
  const pushLine = (section, item) => {
    if (lines.length >= MAX_LINES) return;
    const { label, sentence } = summarizeBullet(item);
    const body = sentence ? sentence.charAt(0).toUpperCase() + sentence.slice(1) : sentence;
    lines.push(truncateLine(`**${label || section.title}** — ${body}`));
  };
  for (let round = 0; round < 2 && lines.length < MAX_LINES; round++) {
    for (const section of sections) {
      const item = (section.items || [])[round];
      if (item) pushLine(section, item);
      if (lines.length >= MAX_LINES) break;
    }
  }
  return truncateDescription(lines.join('\n'));
}

function buildChangelogEmbed(entry) {
  const description = summarizeEntry(entry);
  return new EmbedBuilder()
    .setTitle(`📣 What's new in v${entry.version}`)
    .setDescription(description || 'See the full changelog on the dashboard.')
    .setColor(EMBED_COLOR)
    .setFooter({ text: `Released ${entry.date} · Full changelog on the dashboard /version page` });
}

// Versions-history link on the announcement embed (2.0.3): a Link button
// to the dashboard /version page, so readers can see the full changelog
// instead of just the short summary. Built with discord.js builders;
// buildChangelogMessage serializes them to plain JSON so the dashboard
// (which has no bot client and posts via the Discord REST API) can send
// the exact same message as the bot process.
const VERSION_HISTORY_URL = 'https://dashboard.blairsvillenetworksolutions.xyz/version';

function buildChangelogComponents() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setLabel('View version history').setStyle(ButtonStyle.Link).setURL(VERSION_HISTORY_URL),
    ),
  ];
}

// The full message payload for a changelog post — embed + versions-history
// link button, as plain API JSON. Shared by the startup post, the 2.0.3
// refresh (slash command), and the dashboard re-post route.
function buildChangelogMessage(entry) {
  return {
    embeds: [buildChangelogEmbed(entry).toJSON()],
    components: buildChangelogComponents().map((row) => row.toJSON()),
  };
}

// Dashboard validation for the changelog channel picker (2.0.0): '' (or
// null) means "none" and is always valid; anything else must be one of the
// guild's real text channels. Mirrors the 1.16.20 log-channels rule that
// unknown ids are rejected with a 400 naming them, not silently ignored.
function isValidChangelogChannelId(value, textChannelIds) {
  if (value === '' || value == null) return true;
  if (typeof value !== 'string') return false;
  if (textChannelIds instanceof Set) return textChannelIds.has(value);
  if (Array.isArray(textChannelIds)) return textChannelIds.includes(value);
  return false;
}

// Post this version's changelog to one guild's configured channel and
// record the version. Shared core for the startup post and the 2.0.3
// refresh (slash command /changelog-refresh and the dashboard re-post
// button): reads the guild's settings, validates the channel, sends the
// embed + versions-history link button, and records lastChangelogVersion
// only after a successful send. Returns a status object; never throws for
// a per-guild problem (missing channel, no permission, failed send) —
// those are logged and skipped. A failed post does NOT record the version.
// opts.recordVersion (2.0.4): set false to post without touching the
// watermark — the refresh path uses it when re-posting an OLD version, so
// the watermark never moves backwards and the next startup does not
// re-post the newer version.
async function postChangelogNow(guild, entry, deps = {}, opts = {}) {
  const getSettings = deps.getSettings || guildSettings.getGuildSettings;
  const setSettings = deps.setSettings || guildSettings.setGuildSettings;
  const version = entry.version;
  let settings;
  try {
    settings = await getSettings(guild.id);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: could not read settings, skipping:`, err?.message || err);
    return { status: 'failed', reason: 'settings-read-failed' };
  }
  const channelId = settings?.changelogChannelId || '';
  if (!channelId) return { status: 'skipped', reason: 'no-channel' };
  let channel;
  try {
    channel = await guild.channels.fetch(channelId);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: changelog channel ${channelId} could not be fetched (deleted?):`, err?.message || err);
    return { status: 'skipped', reason: 'channel-missing' };
  }
  if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) {
    console.warn(`[changelog] ${guild.id}: changelog channel ${channelId} is not a text channel, skipping.`);
    return { status: 'skipped', reason: 'channel-not-text' };
  }
  try {
    await channel.send(buildChangelogMessage(entry));
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: failed to post changelog to #${channelId}:`, err?.message || err);
    return { status: 'failed', reason: 'send-failed' };
  }
  if (opts.recordVersion === false) {
    console.log(`[changelog] Posted v${version} changelog to ${guild.name || guild.id} (refresh — watermark untouched).`);
    return { status: 'posted', channelId, channelName: channel.name || null };
  }
  try {
    const { saved } = await setSettings(guild.id, { lastChangelogVersion: version });
    if (!saved) console.warn(`[changelog] ${guild.id}: posted v${version} but the version could not be recorded (DB write failed) — will retry next startup.`);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: posted v${version} but recording it failed:`, err?.message || err);
  }
  console.log(`[changelog] Posted v${version} changelog to ${guild.name || guild.id}.`);
  return { status: 'posted', channelId, channelName: channel.name || null };
}

// Compare two x.y.z versions numerically: -1, 0, or 1. Unparseable parts
// count as 0.
function compareVersions(a, b) {
  const pa = String(a || '').split('.').map((p) => parseInt(p, 10) || 0);
  const pb = String(b || '').split('.').map((p) => parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

function isSemver(value) {
  return /^\d+\.\d+\.\d+$/.test(String(value || ''));
}

// 2.0.4 backfill: the changelog entries strictly between the guild's last
// posted version and the running version, oldest first. Entries come from
// CHANGELOG.md (newest first in the file), so the filter also sorts. A
// version with no entry is never in `entries`, so it is skipped by
// construction.
function missedVersionsBetween(last, current, entries) {
  return (entries || [])
    .filter((e) => compareVersions(e.version, last) > 0 && compareVersions(e.version, current) < 0)
    .sort((a, b) => compareVersions(a.version, b.version));
}

// Startup post for one guild with backfill (2.0.4). When the running
// version is ahead of the guild's last posted version, post ONE
// announcement per missed version, oldest to newest, then the current
// version — so deploying two versions in one restart (e.g. 2.0.2 + 2.0.3
// together) no longer silently skips the middle one. Each post records
// its own version as it goes, so a failure mid-sequence leaves the
// watermark at the last version actually posted and the next startup
// retries the rest. A skipped/failed version stops the sequence so the
// watermark never jumps past an unposted version. Guilds that never
// posted (last is NULL, or not a real version) keep the old behavior:
// only the current version, never the whole history.
async function postChangelogBackfillForGuild(guild, currentEntry, entries, deps = {}) {
  const getSettings = deps.getSettings || guildSettings.getGuildSettings;
  let settings;
  try {
    settings = await getSettings(guild.id);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: could not read settings, skipping:`, err?.message || err);
    return { status: 'failed', reason: 'settings-read-failed', postedCount: 0 };
  }
  const last = settings?.lastChangelogVersion || null;
  const current = currentEntry.version;
  if (last === current) return { status: 'skipped', reason: 'up-to-date', postedCount: 0 };
  const toPost = last != null && isSemver(last)
    ? [...missedVersionsBetween(last, current, entries), currentEntry]
    : [currentEntry];
  let postedCount = 0;
  for (const entry of toPost) {
    const r = await postChangelogNow(guild, entry, deps);
    if (r.status === 'posted') { postedCount++; continue; }
    return { status: r.status, reason: r.reason, postedCount, version: entry.version };
  }
  return { status: 'posted', postedCount, version: current };
}

// Startup post for one guild: same as postChangelogNow, except a guild
// whose last posted version already matches is skipped (post once per
// version per guild). The refresh path deliberately has no such skip.
async function postChangelogForGuild(guild, entry, deps = {}) {
  const getSettings = deps.getSettings || guildSettings.getGuildSettings;
  let settings;
  try {
    settings = await getSettings(guild.id);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: could not read settings, skipping:`, err?.message || err);
    return { status: 'failed', reason: 'settings-read-failed' };
  }
  if (settings?.lastChangelogVersion === entry.version) return { status: 'skipped', reason: 'up-to-date' };
  return postChangelogNow(guild, entry, deps);
}

// 2.1.5: delete the bot's previous announcement(s) for this version
// from the changelog channel, so a refresh replaces the old post instead
// of leaving two. Matches the bot's own messages whose embed title is
// the changelog title for this version (the channel only carries the
// bot's announcements, and the title is version-specific, so nothing
// else can match). Best-effort: any failure is logged and the refresh
// still posts. Returns how many were deleted. The bot can always delete
// its own messages, so no extra permission is needed.
async function deletePreviousVersionPosts(guild, version, deps = {}) {
  const getSettings = deps.getSettings || guildSettings.getGuildSettings;
  let settings;
  try {
    settings = await getSettings(guild.id);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: could not read settings for delete-previous, skipping:`, err?.message || err);
    return 0;
  }
  const channelId = settings?.changelogChannelId || '';
  if (!channelId) return 0;
  let channel;
  try {
    channel = await guild.channels.fetch(channelId);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: changelog channel ${channelId} could not be fetched for delete-previous:`, err?.message || err);
    return 0;
  }
  if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) return 0;
  let messages;
  try {
    messages = await channel.messages.fetch({ limit: 100 });
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: could not fetch messages for delete-previous:`, err?.message || err);
    return 0;
  }
  const botId = guild.client?.user?.id || null;
  const title = `📣 What's new in v${version}`;
  let deleted = 0;
  for (const msg of messages.values()) {
    if (botId && msg.author?.id !== botId) continue;
    if (!botId && !msg.author?.bot) continue;
    if (!(msg.embeds || []).some((e) => e.title === title)) continue;
    try {
      await msg.delete();
      deleted++;
    } catch (err) {
      console.warn(`[changelog] ${guild.id}: could not delete old v${version} post ${msg.id}:`, err?.message || err);
    }
  }
  if (deleted) console.log(`[changelog] Deleted ${deleted} old v${version} changelog post(s) in ${guild.name || guild.id}.`);
  return deleted;
}

// 2.0.3 refresh entry point (slash command /changelog-refresh): re-post
// the RUNNING version's changelog to this guild's configured channel,
// even if it was already posted — that is the point, the changelog text
// may have been edited after the startup post. The content is parsed
// fresh from CHANGELOG.md at call time, so an edited entry posts its new
// text. Returns a status object; 'posted' only after a successful send.
//
// 2.0.4: opts.version posts THAT version's entry instead (the way to post
// an already-skipped version, e.g. 2.0.2 after 2.0.3 already posted). The
// watermark is only ever moved FORWARDS: re-posting an old version leaves
// lastChangelogVersion alone, so the next startup does not re-post the
// newer version.
// 2.1.5: the refresh first deletes the bot's previous post(s) for that
// version, so the new post replaces the old one instead of leaving two.
async function refreshChangelogForGuild(guild, opts = {}) {
  const version = opts.version || require('../../package.json').version;
  const entries = opts.entries || loadChangelog();
  const entry = entries.find((e) => e.version === version);
  if (!entry) return { status: 'failed', reason: 'no-entry', version };
  const getSettings = opts.getSettings || guildSettings.getGuildSettings;
  let stored = null;
  try {
    stored = (await getSettings(guild.id))?.lastChangelogVersion || null;
  } catch {
    stored = null;
  }
  const recordVersion = !stored || compareVersions(version, stored) > 0;
  const deletedCount = await deletePreviousVersionPosts(guild, version, opts);
  const result = await postChangelogNow(guild, entry, opts, { recordVersion });
  return { ...result, version, deletedCount };
}

// Startup entry point (called from premiumReady via safeStart). opts is
// for tests: { version, entries, getSettings, setSettings } — production
// passes nothing and reads the running version from package.json and the
// entries from CHANGELOG.md. Never throws. 2.0.4: posts one announcement
// per missed version (oldest to newest) when the running version is ahead
// of a guild's last posted version, so a multi-version deploy in one
// restart no longer silently skips the versions in between.
async function postChangelogsOnStartup(client, opts = {}) {
  const version = opts.version || require('../../package.json').version;
  const entries = opts.entries || loadChangelog();
  const entry = entries.find((e) => e.version === version);
  if (!entry) {
    console.log(`[changelog] No changelog entry for v${version} — nothing to post.`);
    return { version, posted: 0, skipped: 0, failed: 0, results: [] };
  }
  const guilds = [...(client?.guilds?.cache?.values() || [])];
  const results = [];
  for (const guild of guilds) {
    try {
      const r = await postChangelogBackfillForGuild(guild, entry, entries, opts);
      results.push({ guildId: guild.id, ...r });
    } catch (err) {
      console.warn(`[changelog] ${guild.id}: unexpected error, skipping:`, err?.message || err);
      results.push({ guildId: guild.id, status: 'failed', reason: 'unexpected', postedCount: 0 });
    }
  }
  const posted = results.reduce((n, r) => n + (r.postedCount || 0), 0);
  const failed = results.filter((r) => r.status === 'failed').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  console.log(`[changelog] Startup check for v${version}: ${posted} posted, ${skipped} skipped, ${failed} failed across ${results.length} guild(s).`);
  return { version, posted, skipped, failed, results };
}

module.exports = {
  buildChangelogEmbed,
  buildChangelogComponents,
  buildChangelogMessage,
  summarizeEntry,
  summarizeBullet,
  compareVersions,
  missedVersionsBetween,
  postChangelogBackfillForGuild,
  postChangelogForGuild,
  postChangelogNow,
  deletePreviousVersionPosts,
  refreshChangelogForGuild,
  postChangelogsOnStartup,
  isValidChangelogChannelId,
  VERSION_HISTORY_URL,
  MAX_LINES,
  MAX_LINE_CHARS,
  MAX_DESCRIPTION_CHARS,
};
