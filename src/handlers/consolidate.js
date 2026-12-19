// Consolidation (1.15.0, breaking change): Discord caps an app at 100 top-level
// CHAT_INPUT commands per scope, and this bot has 268 flat slash commands.
// The 268 command files are NOT edited — grouping happens here, at the JSON
// level, and routing happens through a parent execute() that looks up the
// original child module. /ban becomes /mod ban, /play becomes /music play.
//
// Structure: one parent per folder (utility splits in two), standalone
// commands that already have subcommands stay top-level (serverbackup,
// giveaway, mediathreads), and the two MESSAGE context-menu commands stay
// standalone. Children that already define subcommands become SUBCOMMAND
// GROUPs under their parent (their own getSubcommand() calls still work);
// plain children become SUBCOMMANDs.
//
// Permissions: a child's default_member_permissions cannot live on a
// subcommand. If every child in a parent shares one value it is set on the
// parent; otherwise the parent stays open and the router enforces each
// child's original permission at runtime before calling its execute().
const fs = require('fs');
const path = require('path');
const { errorEmbed } = require('../utils/embeds');
const { shouldAutoDeleteReply, armReplyAutoDelete } = require('../utils/replyAutoDelete');
const { isOwner } = require('../utils/ownerCheck');

// folder -> parent command name. null = keep each file as its own top-level
// command (those files already define subcommands of their own).
const PARENT_MAP = {
  admin: null, // serverbackup
  botidentity: null, // botidentity (standalone, has subcommands)
  ai: 'ai',
  applications: 'application',
  automod: 'automod',
  birthdays: 'birthday',
  bitchy: 'bitchy',
  casino: 'casino',
  changelog: null, // changelog-refresh (standalone top-level — /tools is at Discord's 25-subcommand cap)
  dnd: null, // dnd (standalone, has subcommands + groups)
  counting: 'counting',
  customcommands: 'custom',
  economy: 'economy',
  emojis: 'emoji',
  evil: 'evil',
  faq: 'faq',
  facts: 'facts',
  fun: 'fun',
  games: 'games',
  gameservers: 'gameserver',
  giveaways: null, // giveaway
  invites: 'invite',
  kinky: 'kinky',
  leveling: 'level',
  love: 'love',
  media: null, // mediathreads
  moderation: 'mod',
  modmail: 'modmail',
  music: 'music',
  norse: null, // norse (standalone, has subcommands)
  owner: 'owner',
  polls: null, // poll-refresh, poll-edit (standalone top-level — /tools is at Discord's 25-subcommand cap)
  reactionroles: 'reactionroles',
  roles: 'role',
  staff: 'staff',
  starboard: 'starboard',
  steam: 'steam',
  sticky: 'sticky',
  streams: 'stream',
  suggestions: 'suggest',
  tempvc: 'tempvc',
  tickets: 'ticket',
  utility: 'utility', // split in two — see UTILITY_TOOLS
  verification: 'verify',
  weather: 'weather',
  welcome: 'welcome',
};

// utility/ has 46 chat commands — too many for one parent (25 max). These
// go to the `tools` parent (posting, scheduling, automation); the rest stay
// under `utility` (info, stats, setup). Both end up at or under the cap.
const UTILITY_TOOLS = new Set([
  'afk', 'afk-list', 'afk-remove',
  'announce', 'autopublish', 'autorole', 'autoresponder',
  'bookmark', 'event',
  'poll', 'poll-end', 'poll-results',
  'reengage-optout', 'reengage-preview', 'reengage-setup',
  'remind', 'remindme',
  'rules', 'rules-edit', 'rules-setup',
  'schedule', 'schedule-cancel', 'schedule-list',
  'translate', 'translate-setup',
]);

const PARENT_DESCRIPTIONS = {
  ai: 'Ask the AI and manage AI chat settings.',
  application: 'Manage server applications and submissions.',
  automod: 'Configure automatic moderation and filters.',
  birthday: 'Set birthdays and birthday announcements.',
  bitchy: 'Sassy comebacks — shade, reads, clapbacks.',
  casino: 'Casino games — slots, blackjack, roulette and more.',
  counting: 'Counting game and bump settings.',
  custom: 'Create custom auto-response commands.',
  economy: 'Money, jobs, shop, and trading.',
  emoji: 'Manage server emoji.',
  evil: 'Villainous fun — curses, hexes, plots, minions.',
  faq: 'Frequently asked questions and answers.',
  facts: 'History, space, animals, and fun facts.',
  fun: 'Fun commands, games, and social actions.',
  games: 'Party games — Hangry Games, guessing, sentences.',
  gameserver: 'Check game server status and manage servers.',
  invite: 'Invite tracking, rewards, and leaderboards.',
  kinky: 'Playful adult interactions (NSFW channels, consent first).',
  level: 'Levels, XP, ranks, and prestige.',
  love: 'Marriage, reputation, and fun profiles.',
  mod: 'Moderation tools for staff.',
  modmail: 'Modmail setup and ticket management.',
  music: 'Play music and manage the queue.',
  owner: 'Bot owner controls.',
  reactionroles: 'Reaction roles — setup and manage.',
  role: 'Role management and color roles.',
  staff: 'Staff tools — bot flags, errors, and antinuke.',
  starboard: 'Starboard setup and configuration.',
  steam: 'Steam account linking and info.',
  sticky: 'Sticky messages that stay at the bottom of a channel.',
  stream: 'Stream announcements and live checks.',
  suggest: 'Suggestions and suggestion settings.',
  tempvc: 'Temporary voice channels.',
  ticket: 'Support tickets — setup and manage.',
  tools: 'Posting, scheduling, and automation tools.',
  utility: 'Info, stats, and server tools.',
  verify: 'Verification setup and management.',
  weather: 'Weather forecasts and settings.',
  welcome: 'Welcome and goodbye messages.',
};

const PERM_NAMES = {
  2: 'Kick Members',
  4: 'Ban Members',
  8: 'Administrator',
  16: 'Manage Channels',
  32: 'Manage Server',
  8192: 'Manage Messages',
  1048576: 'Manage Events',
  268435456: 'Manage Roles',
  1073741824: 'Manage Emojis & Stickers',
  1099511627776: 'Moderate Members (Timeout)',
};

// Load every flat command file exactly the way the bot always has.
function loadFlatCommands() {
  const commandsPath = path.join(__dirname, '..', 'commands');
  const flat = [];
  for (const folder of fs.readdirSync(commandsPath)) {
    const folderPath = path.join(commandsPath, folder);
    if (!fs.statSync(folderPath).isDirectory()) continue;
    for (const file of fs.readdirSync(folderPath).filter((f) => f.endsWith('.js'))) {
      const module = require(path.join(folderPath, file));
      if (!module?.data?.name || typeof module.execute !== 'function') {
        console.warn(`[commands] Skipping ${folder}/${file}: missing data.name or execute().`);
        continue;
      }
      flat.push({ folder, file, module, json: module.data.toJSON() });
    }
  }
  return flat;
}
const { ephemeralReplies } = require('../utils/ephemeral');

// Strip the parent-name prefix from a child name, e.g. `reactionroles-setup`
// under parent `reactionroles` -> `setup`. The prefix must be followed by
// '-', and the parent name minus/plus a trailing 's' also counts
// (parent `application` vs child prefix `application-`). If stripping would
// leave an empty name, or the name carries no parent prefix, keep it whole.
function stripPrefix(childName, parentName) {
  const prefixes = [parentName];
  if (parentName.endsWith('s')) prefixes.push(parentName.slice(0, -1));
  else prefixes.push(`${parentName}s`);
  for (const prefix of prefixes) {
    if (childName === prefix) return '';
    if (childName.startsWith(`${prefix}-`)) return childName.slice(prefix.length + 1);
  }
  return childName;
}

function buildConsolidated() {
  const flat = loadFlatCommands();
  const topLevel = [];
  const parents = new Map(); // parentName -> { children: Map, perms: Set, options: [] }
  const collisions = [];
  const seenFlat = new Set();

  const getParent = (name) => {
    if (!parents.has(name)) parents.set(name, { children: new Map(), perms: new Set(), options: [] });
    return parents.get(name);
  };

  for (const item of flat) {
    const { folder, module, json } = item;
    if (seenFlat.has(json.name)) throw new Error(`Duplicate flat command name: ${json.name}`);
    seenFlat.add(json.name);
    // Context-menu commands and already-grouped standalones keep their own
    // top-level slot. Owner override (2.2.29): a standalone's
    // default_member_permissions is dropped from the deployed definition —
    // Discord hides the command from members without it, which also hid it
    // from the bot owner in guilds where he lacks the permission. Each
    // such standalone now enforces the same permission at runtime (and
    // the dispatcher grants the owner Administrator memberPermissions).
    if ((json.type ?? 1) !== 1 || PARENT_MAP[folder] === null) {
      if ((json.type ?? 1) === 1 && json.default_member_permissions) {
        const stripped = { ...json };
        delete stripped.default_member_permissions;
        topLevel.push({ ...module, data: { name: json.name, description: json.description, toJSON: () => stripped } });
      } else {
        topLevel.push(module);
      }
      continue;
    }
    const parentName = folder === 'utility' && UTILITY_TOOLS.has(json.name) ? 'tools' : PARENT_MAP[folder];
    const parent = getParent(parentName);

    // Strip top-level-only fields — they cannot live on a subcommand/group.
    const childJson = { ...json };
    delete childJson.default_member_permissions;
    delete childJson.dm_permission;
    delete childJson.contexts;
    delete childJson.nsfw;
    delete childJson.integration_types;
    for (const k of ['name_localizations', 'description_localizations']) {
      if (childJson[k] && Object.keys(childJson[k]).length === 0) delete childJson[k];
    }

    const isGrouped = (childJson.options || []).some((o) => o.type === 1 || o.type === 2);
    let subName = stripPrefix(json.name, parentName) || json.name;
    if (parent.children.has(subName)) {
      // Collision after stripping — keep the fuller name, and report it.
      collisions.push(`${parentName}: "${subName}" taken, keeping full name "${json.name}"`);
      subName = json.name;
      if (parent.children.has(subName)) throw new Error(`Unresolvable subcommand collision in ${parentName}: ${subName}`);
    }
    const option = isGrouped
      ? { type: 2, name: subName, description: childJson.description, options: childJson.options }
      : { type: 1, name: subName, description: childJson.description, ...(childJson.options?.length ? { options: childJson.options } : {}) };
    parent.options.push(option);
    parent.children.set(subName, { module, flatName: json.name, perms: json.default_member_permissions ?? null });
    parent.perms.add(json.default_member_permissions ?? null);
  }

  for (const [parentName, parent] of parents) {
    if (parent.options.length > 25) throw new Error(`Parent /${parentName} has ${parent.options.length} options — over Discord's 25 cap`);
    const json = {
      name: parentName,
      description: PARENT_DESCRIPTIONS[parentName],
      type: 1,
      // M-01: consolidated parents are guild-only — without this they
      // default to DM-usable and every perm-gated child is offered in
      // DMs, where the permission gate is skipped (memberPermissions is
      // null) and the child then crashes on the missing guild.
      dm_permission: false,
      options: parent.options,
    };
    // Owner override (2.2.29): uniform child permissions used to live on
    // the parent as default_member_permissions, which made Discord hide
    // the whole parent from members without them — including the bot
    // owner in guilds where he lacks the permission. The parent now stays
    // visible to everyone and the router enforces each child's permission
    // at runtime (owner exempt), same as mixed-permission parents always
    // did. Tradeoff: non-privileged members see the command in the picker
    // and get a "Missing permissions" reply instead of not seeing it.
    const children = parent.children;
    const data = { name: parentName, description: json.description, toJSON: () => json };
    const parentModule = {
      data,
      isParent: true,
      children,
      async execute(interaction) {
        // 2.1.8: ticket commands stay visible to everyone — the router's
        // own replies for /ticket are public, and the old ephemeral
        // forcing wrapper (replyEphemeral.js, 1.16.3) is gone entirely.
        const ephemeral = parentName === 'ticket' ? false : await ephemeralReplies(interaction.guildId);
        const group = interaction.options.getSubcommandGroup(false);
        const sub = interaction.options.getSubcommand(false);
        const key = group || sub;
        const child = key ? children.get(key) : null;
        if (!child) return interaction.reply({ephemeral, embeds: [errorEmbed('Unknown subcommand', 'That subcommand does not exist.')] });
        // Reply auto-delete (1.16.2): arm BEFORE the permission check, so
        // the router's own "Missing permissions" error reply for an
        // in-scope command fades too. Out-of-scope commands are never
        // armed, so their reply behavior is unchanged.
        if (shouldAutoDeleteReply(parentName, child, interaction)) armReplyAutoDelete(interaction);
        // M-01: defence in depth alongside dm_permission: false — a DM
        // interaction that somehow reaches the router gets a clear
        // "server only" reply instead of a skipped permission check and
        // a generic crash further down.
        if (!interaction.guild) {
          return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'This command only works in a server, not in DMs.')] });
        }
        // Owner override (2.2.29): the bot owner bypasses child permission
        // gates in any guild (dispatcher also grants Administrator
        // memberPermissions; this check is the belt to that suspenders).
        if (child.perms && !isOwner(interaction.user.id) && interaction.memberPermissions && !interaction.memberPermissions.has(child.perms)) {
          const label = PERM_NAMES[child.perms] || 'the required permission';
          return interaction.reply({ephemeral, embeds: [errorEmbed('Missing permissions', `You need the **${label}** permission to use this command.`)] });
        }
        return child.module.execute(interaction);
      },
    };
    topLevel.push(parentModule);
  }

  for (const note of collisions) console.warn(`[commands] ${note}`);
  return {
    topLevel,
    flatCount: flat.length,
    childCount: [...parents.values()].reduce((n, p) => n + p.children.size, 0),
    parentCount: parents.size,
  };
}

// Resolve the flat child a chat-input/autocomplete interaction targets, so
// feature toggles, mod logging, and command logging keep using flat names.
function resolveChild(command, interaction) {
  if (!command?.isParent) return null;
  try {
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand(false);
    const key = group || sub;
    if (!key) return null;
    return command.children.get(key) || null;
  } catch {
    return null;
  }
}

module.exports = { PARENT_MAP, UTILITY_TOOLS, PARENT_DESCRIPTIONS, loadFlatCommands, stripPrefix, buildConsolidated, resolveChild };
