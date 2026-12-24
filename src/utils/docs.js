// Wiki/docs data: static content (docs/content.json) + the command
// reference, generated from commandCatalog() in
// src/handlers/consolidate.js — the same single source the bot deploys
// from — so it can never list a command that doesn't exist (or miss one
// that does). The old regex scan of src/commands/*/*.js silently missed
// every factory-built command (8 of the 10 /kinky subcommands are built
// by kinkyAction.js and have no .setName in their own file) and left
// ~20 folders in raw folder-name categories outside the display order.
// Audience is derived from the catalog's permission bits and
// owner/staff source flags — never hand-written.
//
// Display names are the consolidated invocation paths from the catalog:
// /ban shows as "mod ban", a lifted child (birthday, tempvc) as just
// the parent with its subcommands listed under it, renamed children
// (suggest -> "suggest server") match the deployed names, and
// standalones (serverbackup, giveaway, mediathreads, botidentity, ...)
// keep their own names. The two message context-menu commands have no
// description and stay out of the reference, as before.
const fs = require('fs');
const path = require('path');
const { commandCatalog } = require('../handlers/consolidate');

let contentCache = null;
let contentMtime = 0;

function getContent() {
  const file = path.join(__dirname, '..', '..', 'docs', 'content.json');
  try {
    const mtime = fs.statSync(file).mtimeMs;
    if (!contentCache || mtime !== contentMtime) {
      contentCache = JSON.parse(fs.readFileSync(file, 'utf8'));
      contentMtime = mtime;
    }
  } catch {
    contentCache = { gettingStarted: { title: 'Getting started', intro: '', steps: [] }, guides: [], faq: [] };
  }
  return contentCache;
}

// Folder -> display category, with per-command overrides for the mixed
// utility folder (AFK, polls, scheduled, auto-role) and the newer systems.
// Every command folder has an entry (2.2.38) — a folder missing here
// falls back to its raw name and sorts last, which is how ~20 categories
// used to end up unordered at the bottom of the reference.
const FOLDER_CATEGORY = {
  admin: 'Admin', ai: 'AI', applications: 'Applications', automod: 'Automod',
  birthdays: 'Birthdays', bitchy: 'Bitchy', botidentity: 'Bot Identity',
  casino: 'Casino', changelog: 'Changelog', counting: 'Counting',
  customcommands: 'Custom Commands', dnd: 'DnD', economy: 'Economy',
  emojis: 'Emojis', evil: 'Evil', facts: 'Facts', faq: 'FAQ', fun: 'Fun',
  games: 'Games', gameservers: 'Game Servers', giveaways: 'Giveaways',
  invites: 'Invites', kinky: 'Kinky (18+)', leveling: 'Leveling',
  love: 'Love & Reputation', media: 'Media', moderation: 'Moderation',
  modmail: 'Modmail', music: 'Music', norse: 'Norse', owner: 'Staff / Owner',
  polls: 'Polls', reactionroles: 'Reaction Roles', roles: 'Roles',
  staff: 'Staff / Owner', starboard: 'Starboard', steam: 'Steam',
  sticky: 'Sticky', streams: 'Streams', suggestions: 'Suggestions',
  tempvc: 'Temp VC', tickets: 'Tickets', utility: 'Utility',
  verification: 'Verification', weather: 'Weather', welcome: 'Welcome',
};
const COMMAND_CATEGORY = {
  afk: 'AFK', 'afk-remove': 'AFK', poll: 'Polls', 'poll-end': 'Polls',
  schedule: 'Scheduled', 'schedule-list': 'Scheduled', 'schedule-cancel': 'Scheduled',
  remindme: 'Scheduled', autorole: 'Auto-Role', presence: 'Presence',
  buy: 'Inventory & Trading', sell: 'Inventory & Trading', inventory: 'Inventory & Trading',
  'open-crate': 'Inventory & Trading', use: 'Inventory & Trading',
  trade: 'Inventory & Trading', 'trade-cancel': 'Inventory & Trading',
  botflags: 'Bot Tracking', botflag: 'Bot Tracking', 'botflag-clear': 'Bot Tracking',
  bottrack: 'Bot Tracking',
  countdown: 'Countdowns', prestige: 'Leveling', 'prestige-leaderboard': 'Leveling',
  'ticket-panel': 'Tickets', inviterole: 'Invites',
  dj: 'Music', 'dj-setup': 'Music', 'queue-clear': 'Music',
  'emoji-add': 'Emojis', 'emoji-remove': 'Emojis', 'emoji-list': 'Emojis',
};
const CATEGORY_ORDER = [
  'Moderation', 'Automod', 'Music', 'Utility', 'Bot Identity', 'Tickets',
  'Modmail', 'Leveling', 'Fun', 'Games', 'Counting', 'Birthdays', 'Facts',
  'Norse', 'DnD', 'Love & Reputation', 'Bitchy', 'Evil', 'Kinky (18+)',
  'Giveaways', 'Roles', 'Reaction Roles', 'Streams', 'Game Servers', 'Steam',
  'Applications', 'Invites', 'Staff / Owner', 'Admin', 'Welcome',
  'Verification', 'Suggestions', 'Economy', 'Casino', 'Inventory & Trading',
  'Starboard', 'Custom Commands', 'AFK', 'Polls', 'FAQ', 'Presence',
  'Scheduled', 'Auto-Role', 'Bot Tracking', 'Emojis', 'Countdowns', 'AI',
  'Changelog', 'Media', 'Sticky', 'Temp VC', 'Weather',
];

function audienceOf(entry) {
  if (entry.ownerOnly) return 'Owner';
  if (entry.staffOnly) return 'Staff';
  const perms = Number(entry.perms) || 0;
  if (perms & (8 | 32)) return 'Admin'; // Administrator | ManageGuild
  if (perms) return 'Moderator';
  return 'Everyone';
}

function scanCommands() {
  const out = commandCatalog()
    .filter((entry) => entry.type === 1)
    .map((entry) => ({
      name: entry.displayName,
      description: entry.description,
      category: COMMAND_CATEGORY[entry.flatName] || FOLDER_CATEGORY[entry.folder] || entry.folder,
      audience: audienceOf(entry),
      subcommands: entry.subcommands,
    }));
  out.sort((a, b) => {
    const ca = CATEGORY_ORDER.indexOf(a.category);
    const cb = CATEGORY_ORDER.indexOf(b.category);
    if (ca !== cb) return (ca === -1 ? 99 : ca) - (cb === -1 ? 99 : cb);
    return a.name.localeCompare(b.name);
  });
  return out;
}

function groupedCommands() {
  const groups = [];
  for (const cmd of scanCommands()) {
    let g = groups.find((x) => x.category === cmd.category);
    if (!g) { g = { category: cmd.category, commands: [] }; groups.push(g); }
    g.commands.push(cmd);
  }
  return groups;
}

module.exports = { getContent, scanCommands, groupedCommands };
