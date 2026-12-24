const { SlashCommandBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');

// Since 1.15.0 commands are consolidated into parent commands with
// subcommands (client.commands holds parents, not flat names), so groups
// are defined by PARENT here. The group list below is only presentation
// (labels/blurbs, Discord caps a select menu at 25 options): membership
// is checked against the loaded command set in groupsFor(), and any
// top-level command no group claims lands in "other" automatically —
// the old hand-maintained list silently missed 6 parents (bitchy, evil,
// facts, games, kinky, love) and 6 standalones (botidentity,
// changelog-refresh, dnd, norse, poll-edit, poll-refresh).
//
// Since 1.15.8 the opening view lists CATEGORIES only (one line per group);
// picking a group shows its commands 10 per page with ◀ / ▶ navigation.
const PAGE_SIZE = 10;
const GROUPS = {
  moderation: { label: '🛡️ Moderation', blurb: 'Bans, timeouts, warnings, sticky & automod', parents: ['mod', 'automod', 'sticky'] },
  music: { label: '🎵 Music', blurb: 'Play music in voice channels', parents: ['music'] },
  utility: { label: '🔧 Utility', blurb: 'Everyday server utilities & weather', parents: ['utility', 'weather'] },
  tools: { label: '🧰 Tools', blurb: 'Server tools, emoji & temp voice channels', parents: ['tools', 'emoji', 'tempvc'] },
  fun: { label: '🎲 Fun & Games', blurb: 'Games, counting, birthdays & facts', parents: ['fun', 'counting', 'birthday', 'facts', 'games'] },
  adult: { label: '😈 Kinky, Sass & Evil', blurb: 'Adult fun, shade & villainy (18+)', parents: ['kinky', 'bitchy', 'evil'] },
  tickets: { label: '🎫 Tickets', blurb: 'Support tickets & modmail', parents: ['ticket', 'modmail'] },
  streams: { label: '📺 Streams', blurb: 'Twitch & YouTube announcements', parents: ['stream'] },
  leveling: { label: '🏆 Leveling', blurb: 'XP, ranks, marriage & reputation', parents: ['level', 'love'] },
  steam: { label: '🎮 Steam & Game Servers', blurb: 'Steam profiles, Rust, The Isle & more', parents: ['gameserver', 'steam'] },
  giveaways: { label: '🎉 Giveaways', blurb: 'Run & enter giveaways', standalones: ['giveaway'] },
  roles: { label: '👥 Roles', blurb: 'Role management & self-assignable roles', parents: ['role', 'reactionroles'] },
  norse: { label: '⚔️ Norse & DnD', blurb: 'Norse lore, runes & dice', standalones: ['norse', 'dnd'] },
  owner: { label: '👑 Owner', blurb: 'Bot owner & staff only', parents: ['owner', 'staff'] },
  ai: { label: '🤖 AI Chat', blurb: 'Chat with the AI', parents: ['ai'] },
  application: { label: '📝 Applications', blurb: 'Staff applications', parents: ['application'] },
  economy: { label: '🪙 Economy', blurb: 'Coins, jobs & casino', parents: ['economy', 'casino'] },
  faq: { label: '💬 FAQ & Custom', blurb: 'FAQs & custom commands', parents: ['faq', 'custom'] },
  invite: { label: '📨 Invites', blurb: 'Invite tracking & rewards', parents: ['invite'] },
  starboard: { label: '⭐ Starboard & Suggestions', blurb: 'Starred highlights & server suggestions', parents: ['starboard', 'suggest'] },
  verify: { label: '✅ Welcome & Verification', blurb: 'Verification & welcome setup', parents: ['verify', 'welcome'] },
  other: { label: '📦 Other', blurb: 'Backups, media threads, polls & more', standalones: ['serverbackup', 'mediathreads', 'botidentity', 'changelog-refresh', 'poll-edit', 'poll-refresh'], context: ['Bookmark message', 'Translate message'] },
};

// GROUPS with membership reconciled against the loaded commands: any
// parent/standalone/context-menu command no group claims is appended to
// "other", so a new command can never be unreachable from /help just
// because nobody added it above.
function groupsFor(client) {
  const groups = {};
  const claimed = new Set();
  for (const [key, g] of Object.entries(GROUPS)) {
    groups[key] = {
      ...g,
      parents: [...(g.parents || [])],
      standalones: [...(g.standalones || [])],
      context: [...(g.context || [])],
    };
    for (const name of [...groups[key].parents, ...groups[key].standalones, ...groups[key].context]) claimed.add(name);
  }
  for (const cmd of client.commands.values()) {
    const name = cmd.data.name;
    if (claimed.has(name)) continue;
    const json = cmd.data.toJSON();
    if ((json.type ?? 1) !== 1) groups.other.context.push(name);
    else if (cmd.isParent) groups.other.parents.push(name);
    else groups.other.standalones.push(name);
  }
  return groups;
}

// One line per invocable path: plain subcommands as `/mod ban`, grouped
// children as `/mod warn add`, `/economy job set`, etc. A standalone
// whose options are plain arguments (poll-edit, changelog-refresh) is
// one line, not one line per argument.
function linesForCommand(name, json) {
  const subs = (json.options || []).filter((o) => o.type === 1 || o.type === 2);
  if (!subs.length) return [`**/${name}** — ${json.description}`];
  const lines = [];
  for (const opt of subs) {
    if (opt.type === 2) {
      for (const inner of opt.options || []) lines.push(`**/${name} ${opt.name} ${inner.name}** — ${inner.description}`);
    } else {
      lines.push(`**/${name} ${opt.name}** — ${opt.description}`);
    }
  }
  return lines;
}

function linesForGroup(client, key) {
  const group = groupsFor(client)[key];
  if (!group) return [];
  const lines = [];
  for (const name of [...group.parents, ...group.standalones]) {
    const cmd = client.commands.get(name);
    if (cmd) lines.push(...linesForCommand(name, cmd.data.toJSON()));
  }
  for (const name of group.context) {
    if (client.commands.get(name)) lines.push(`**${name}** — message context menu (right-click a message)`);
  }
  return lines;
}

function pageCount(client, key) {
  return Math.max(1, Math.ceil(linesForGroup(client, key).length / PAGE_SIZE));
}

// Opening view: categories only — one line per group, never the full list.
function homeEmbed(client) {
  const lines = Object.entries(groupsFor(client)).map(([key, g]) => {
    const n = linesForGroup(client, key).length;
    return `**${g.label}** — ${g.blurb} (${n} command${n === 1 ? '' : 's'})`;
  });
  return infoEmbed(
    '🤖 Oracle Raven — Help',
    `Pick a category below to see its commands.\n\n**${countCommands(client)} commands** loaded.\n\n${lines.join('\n')}`,
  );
}

// One page of one group: at most PAGE_SIZE command lines, with the page
// indicator in the title (the shared footer is fixed by infoEmbed).
function groupEmbed(client, key, page = 0) {
  const group = groupsFor(client)[key];
  if (!group) return infoEmbed('Help', 'Unknown category.');
  const lines = linesForGroup(client, key);
  const total = pageCount(client, key);
  const pageClamped = Math.min(Math.max(0, page), total - 1);
  const slice = lines.slice(pageClamped * PAGE_SIZE, (pageClamped + 1) * PAGE_SIZE);
  return infoEmbed(
    `${group.label} — Page ${pageClamped + 1}/${total}`,
    slice.length ? slice.join('\n') : 'No commands in this group.',
  );
}

// Real command total: one per grouped child + one per standalone top-level
// command + one per context-menu command (computed, not hardcoded).
function countCommands(client) {
  let total = 0;
  for (const cmd of client.commands.values()) {
    const json = cmd.data.toJSON();
    if ((json.type ?? 1) !== 1) { total += 1; continue; } // context menu
    if (cmd.isParent) total += (json.options || []).length;
    else total += 1; // standalone chat command counts as one command
  }
  return total;
}

function menuRow(client, currentKey) {
  const groups = groupsFor(client);
  const current = currentKey ? groups[currentKey] : null;
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('help_category')
      .setPlaceholder(current ? current.label : 'Pick a category…')
      .addOptions(Object.entries(groups).map(([key, g]) => ({ label: g.label, value: key }))),
  );
}

function navRow(client, key, page) {
  const total = pageCount(client, key);
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('help_prev')
      .setLabel('◀ Previous')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 0),
    new ButtonBuilder()
      .setCustomId('help_home')
      .setLabel('Back to categories')
      .setEmoji('🏠')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('help_next')
      .setLabel('Next ▶')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= total - 1),
  );
}

// Home view: menu only. Group view: menu + navigation buttons, so users can
// switch groups without going back first.
function componentsFor(client, view) {
  if (view.type === 'group') return [menuRow(client, view.key), navRow(client, view.key, view.page)];
  return [menuRow(client, null)];
}

function embedFor(client, view) {
  return view.type === 'group'
    ? groupEmbed(client, view.key, view.page)
    : homeEmbed(client);
}

module.exports = {
  data: new SlashCommandBuilder().setName('help').setDescription('List all commands, grouped by category.'),
  async execute(interaction) {
    // View state lives in this closure; the collector below mutates it.
    const ephemeral = await ephemeralReplies(interaction.guildId);
    let view = { type: 'home' };
    const response = await interaction.reply({ephemeral,
      embeds: [homeEmbed(interaction.client)],
      components: componentsFor(interaction.client, view),
      withResponse: true,
    });
    const reply = response.resource.message;
    // Public since 1.15.7 — only the invoker may use the menu or the
    // navigation buttons (others get "This interaction failed" from Discord
    // instead of hijacking the list). No componentType filter: the collector
    // must accept both the select menu and the buttons.
    const collector = reply.createMessageComponentCollector({ time: 120_000, filter: (i) => i.user.id === interaction.user.id });
    collector.on('collect', async (i) => {
      if (i.customId === 'help_category') {
        view = { type: 'group', key: i.values[0], page: 0 };
      } else if (i.customId === 'help_prev' && view.type === 'group') {
        view = { ...view, page: Math.max(0, view.page - 1) };
      } else if (i.customId === 'help_next' && view.type === 'group') {
        view = { ...view, page: Math.min(pageCount(interaction.client, view.key) - 1, view.page + 1) };
      } else if (i.customId === 'help_home') {
        view = { type: 'home' };
      } else {
        return;
      }
      await i.update({ embeds: [embedFor(interaction.client, view)], components: componentsFor(interaction.client, view) });
    });
    collector.on('end', async () => {
      await interaction.editReply({components: [] }).catch(() => {});
    });
  },
  // Exported for tests (tmp/verify-help.js).
  GROUPS,
  groupsFor,
  PAGE_SIZE,
  linesForGroup,
  groupEmbed,
  homeEmbed,
  pageCount,
  countCommands,
  componentsFor,
  embedFor,
};
