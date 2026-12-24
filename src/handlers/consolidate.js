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

// The parent a flat chat command consolidates under, or null when its
// folder keeps every file as its own top-level command. A folder missing
// from PARENT_MAP is a hard startup error naming the folder — the old
// behavior built a parent literally named `undefined` and only failed
// later, at deploy time, with no hint which folder caused it.
function parentNameFor(folder, flatName) {
  if (!(folder in PARENT_MAP)) {
    throw new Error(`Command folder "${folder}" is not in PARENT_MAP (src/handlers/consolidate.js) — add an entry for it (a parent name, or null to keep its commands standalone) before starting.`);
  }
  if (PARENT_MAP[folder] === null) return null;
  return folder === 'utility' && UTILITY_TOOLS.has(flatName) ? 'tools' : PARENT_MAP[folder];
}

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

// De-doubling (2.2.32): a child whose name repeats its parent must not
// surface as `/birthday birthday set` or `/suggest suggest`. Grouped
// children named exactly like the parent (birthday, tempvc) have their
// own subcommands lifted to parent level in buildConsolidated below.
// Plain children named like the parent, and children that repeat the
// parent stem without a hyphen stripPrefix can cut (suggestions-setup,
// inviteleaderboard, linksteam, ...), get a short explicit name here.
// Keyed `${parent}:${flatName}` so docs.js shows the same names.
const SUBCOMMAND_RENAMES = {
  'automod:automod': 'view',
  'economy:eco-leaderboard': 'leaderboard',
  'emoji:steal-emoji': 'steal',
  'gameserver:serverstatus': 'status',
  'invite:invites': 'stats',
  'invite:inviteleaderboard': 'leaderboard',
  'invite:invitereward': 'reward',
  'invite:inviterole': 'role',
  'invite:myinviterewards': 'myrewards',
  'level:levelrewards': 'rewards',
  'level:levelup-channel': 'channel',
  'level:setlevel': 'set',
  'mod:modlog-setup': 'log-setup',
  'role:boosterrole': 'booster',
  'role:color-remove-role': 'color-remove',
  'role:rolemenu': 'menu',
  'role:statusrole': 'status',
  'role:temprole': 'temp',
  'steam:steam': 'profile',
  'steam:linksteam': 'link',
  'suggest:suggest': 'server',
  'suggest:suggestions-setup': 'setup',
  'verify:verify': 'start',
  'weather:weather': 'current',
};

// The subcommand/group name a flat child gets under its parent. Returns
// '' for a grouped child named exactly like the parent — buildConsolidated
// lifts those subcommands instead of nesting them under a doubled name.
function subcommandName(flatName, parentName, isGrouped) {
  if (isGrouped && flatName === parentName) return '';
  return SUBCOMMAND_RENAMES[`${parentName}:${flatName}`]
    || stripPrefix(flatName, parentName)
    || flatName;
}

// Picker ordering: main action first, setup/admin last, everything else
// keeps its existing (file) order between them. Lifted subcommands and
// the renamed main actions lead their parent.
const MAIN_FIRST = new Set([
  'suggest:server', 'weather:current', 'steam:profile',
  'verify:start', 'invite:stats', 'automod:view', 'application:apply',
]);
const ADMIN_LAST = new Set(['level:set']);
function optionTier(parentName, option, lifted) {
  if (lifted || MAIN_FIRST.has(`${parentName}:${option.name}`)) return 0;
  if (option.name === 'setup' || option.name.endsWith('-setup')
    || ADMIN_LAST.has(`${parentName}:${option.name}`)) return 2;
  return 1;
}

function buildConsolidated() {
  const flat = loadFlatCommands();
  const topLevel = [];
  const parents = new Map(); // parentName -> { children: Map, options: [] }
  const collisions = [];
  const seenFlat = new Set();
  let groupedChildCount = 0;

  const getParent = (name) => {
    if (!parents.has(name)) parents.set(name, { children: new Map(), options: [] });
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
    const mappedParent = parentNameFor(folder, json.name);
    if ((json.type ?? 1) !== 1 || mappedParent === null) {
      if ((json.type ?? 1) === 1 && json.default_member_permissions) {
        const stripped = { ...json };
        delete stripped.default_member_permissions;
        topLevel.push({ ...module, data: { name: json.name, description: json.description, toJSON: () => stripped } });
      } else {
        topLevel.push(module);
      }
      continue;
    }
    const parentName = mappedParent;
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
    const entry = { module, flatName: json.name, perms: json.default_member_permissions ?? null };
    groupedChildCount += 1;

    // Lifted child (2.2.32): grouped and named exactly like the parent
    // (birthday, tempvc) — its subcommands move up to parent level so
    // the path is /birthday set, never /birthday birthday set. Every
    // lifted name maps to the same child entry, so routing, permission
    // checks, resolveChild, and hot-reload keep working unchanged; the
    // child's own getSubcommand() still returns its subcommand name.
    // Only plain subcommands can lift — a nested group would exceed
    // Discord's parent > group > subcommand depth.
    if (subcommandName(json.name, parentName, isGrouped) === '') {
      for (const inner of childJson.options) {
        if (inner.type !== 1) throw new Error(`Cannot lift /${parentName} ${json.name}: "${inner.name}" is not a plain subcommand`);
        if (parent.children.has(inner.name)) throw new Error(`Unresolvable subcommand collision in ${parentName}: ${inner.name}`);
        parent.options.push({ option: inner, tier: optionTier(parentName, inner, true) });
        parent.children.set(inner.name, entry);
      }
      continue;
    }

    let subName = subcommandName(json.name, parentName, isGrouped);
    if (parent.children.has(subName)) {
      // Collision after stripping/renaming — keep the fuller name, and
      // report it. (No collisions exist as of 2.2.32; this is a guard.)
      collisions.push(`${parentName}: "${subName}" taken, keeping full name "${json.name}"`);
      subName = json.name;
      if (parent.children.has(subName)) throw new Error(`Unresolvable subcommand collision in ${parentName}: ${subName}`);
    }
    const option = isGrouped
      ? { type: 2, name: subName, description: childJson.description, options: childJson.options }
      : { type: 1, name: subName, description: childJson.description, ...(childJson.options?.length ? { options: childJson.options } : {}) };
    parent.options.push({ option, tier: optionTier(parentName, option, false) });
    parent.children.set(subName, entry);
  }

  for (const [parentName, parent] of parents) {
    // Main action first, setup/admin last (stable within each tier).
    parent.options.sort((a, b) => a.tier - b.tier);
    parent.options = parent.options.map(({ option }) => option);
    // Discord caps a command at 25 subcommands/groups (/tools sits at
    // exactly 25). Fail at startup naming the parent and the count,
    // instead of letting Discord reject the whole deploy payload.
    if (parent.options.length > 25) {
      throw new Error(`Parent /${parentName} has ${parent.options.length} subcommands/groups — over Discord's 25-per-command cap. Move a command to another parent or split the folder (PARENT_MAP / UTILITY_TOOLS in src/handlers/consolidate.js).`);
    }
    if (!PARENT_DESCRIPTIONS[parentName]) {
      throw new Error(`Parent /${parentName} has no PARENT_DESCRIPTIONS entry (src/handlers/consolidate.js) — Discord requires a description on every command.`);
    }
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
    // Flat children grouped under parents. Not children.size: a lifted
    // child (birthday/tempvc) registers one key per subcommand.
    childCount: groupedChildCount,
    parentCount: parents.size,
  };
}

// The one command catalog (2.2.38). Every consumer that used to scan
// src/commands itself — /help's groups, the docs reference, the dashboard
// toggle catalog, commandNames — derives from this instead, so they can
// no longer drift from what buildConsolidated() actually deploys (the old
// scans missed whole parents/standalones in /help and every factory-built
// kinky command in the docs). One entry per flat command file:
//   folder/file   where it lives on disk
//   flatName      its own data.name ('ban', 'Bookmark message')
//   toggleKey     the feature-toggle key: the file base name, unchanged
//                 from the old dashboard filename scan, so saved toggles
//                 (including 'bookmark-message' / 'translate-message'
//                 for the context menus) keep applying
//   type          Discord command type (1 chat, 3 message context menu)
//   parent        consolidated parent name, or null when standalone
//   subcommand    its name under the parent ('' for a lifted child like
//                 birthday, null when standalone)
//   displayName   how users invoke it, without the slash: 'mod ban',
//                 'birthday' (lifted), 'norse', 'Bookmark message'
//   description   flat description (null for context menus)
//   perms         default_member_permissions as deployed on the flat
//                 command (string), or null
//   subcommands   inner subcommand/group names for grouped commands
//   ownerOnly/staffOnly  source checks (requireOwner/isOwner/isStaff),
//                 for the docs audience column — derived here, once,
//                 instead of regex-scanning in docs.js
// Cached per process: command files only change on restart/deploy, same
// as the loaded command set itself.
let catalogCache = null;
function commandCatalog() {
  if (catalogCache) return catalogCache;
  catalogCache = loadFlatCommands().map(({ folder, file, json }) => {
    const type = json.type ?? 1;
    const mappedParent = parentNameFor(folder, json.name);
    const parent = type === 1 ? mappedParent : null;
    const isGrouped = (json.options || []).some((o) => o.type === 1 || o.type === 2);
    const subcommand = parent ? subcommandName(json.name, parent, isGrouped) : null;
    const source = fs.readFileSync(path.join(__dirname, '..', 'commands', folder, file), 'utf8');
    return {
      folder,
      file,
      flatName: json.name,
      toggleKey: file.replace(/\.js$/, ''),
      type,
      parent,
      subcommand,
      displayName: parent ? (subcommand ? `${parent} ${subcommand}` : parent) : json.name,
      description: json.description ?? null,
      perms: json.default_member_permissions ?? null,
      // Groups expand to their leaf paths ('character create'), so the
      // docs reference lists invocable subcommands, not group names.
      subcommands: (json.options || [])
        .filter((o) => o.type === 1 || o.type === 2)
        .flatMap((o) => (o.type === 2 ? (o.options || []).map((inner) => `${o.name} ${inner.name}`) : [o.name])),
      ownerOnly: /requireOwner|isOwner\(/.test(source),
      staffOnly: /isStaff\(/.test(source),
    };
  });
  return catalogCache;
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

module.exports = { PARENT_MAP, UTILITY_TOOLS, PARENT_DESCRIPTIONS, SUBCOMMAND_RENAMES, loadFlatCommands, stripPrefix, subcommandName, parentNameFor, buildConsolidated, commandCatalog, resolveChild };
