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
async function postChangelogNow(guild, entry, deps = {}) {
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
  try {
    const { saved } = await setSettings(guild.id, { lastChangelogVersion: version });
    if (!saved) console.warn(`[changelog] ${guild.id}: posted v${version} but the version could not be recorded (DB write failed) — will retry next startup.`);
  } catch (err) {
    console.warn(`[changelog] ${guild.id}: posted v${version} but recording it failed:`, err?.message || err);
  }
  console.log(`[changelog] Posted v${version} changelog to ${guild.name || guild.id}.`);
  return { status: 'posted', channelId, channelName: channel.name || null };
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

// 2.0.3 refresh entry point (slash command /changelog-refresh): re-post
// the RUNNING version's changelog to this guild's configured channel,
// even if it was already posted — that is the point, the changelog text
// may have been edited after the startup post. The content is parsed
// fresh from CHANGELOG.md at call time, so an edited entry posts its new
// text. Returns a status object; 'posted' only after a successful send.
async function refreshChangelogForGuild(guild, opts = {}) {
  const version = opts.version || require('../../package.json').version;
  const entries = opts.entries || loadChangelog();
  const entry = entries.find((e) => e.version === version);
  if (!entry) return { status: 'failed', reason: 'no-entry', version };
  const result = await postChangelogNow(guild, entry, opts);
  return { ...result, version };
}

// Startup entry point (called from premiumReady via safeStart). opts is
// for tests: { version, entries, getSettings, setSettings } — production
// passes nothing and reads the running version from package.json and the
// entries from CHANGELOG.md. Never throws.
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
      const r = await postChangelogForGuild(guild, entry, opts);
      results.push({ guildId: guild.id, ...r });
    } catch (err) {
      console.warn(`[changelog] ${guild.id}: unexpected error, skipping:`, err?.message || err);
      results.push({ guildId: guild.id, status: 'failed', reason: 'unexpected' });
    }
  }
  const posted = results.filter((r) => r.status === 'posted').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  console.log(`[changelog] Startup check for v${version}: ${posted} posted, ${results.length - posted - failed} skipped, ${failed} failed across ${results.length} guild(s).`);
  return { version, posted, skipped: results.length - posted - failed, failed, results };
}

module.exports = {
  buildChangelogEmbed,
  buildChangelogComponents,
  buildChangelogMessage,
  summarizeEntry,
  summarizeBullet,
  postChangelogForGuild,
  postChangelogNow,
  refreshChangelogForGuild,
  postChangelogsOnStartup,
  isValidChangelogChannelId,
  VERSION_HISTORY_URL,
  MAX_LINES,
  MAX_LINE_CHARS,
  MAX_DESCRIPTION_CHARS,
};
