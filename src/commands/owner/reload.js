const { SlashCommandBuilder } = require('discord.js');
const path = require('path');
const { requireOwner } = require('../../utils/ownerCheck');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');
const { commandCatalog } = require('../../handlers/consolidate');

// Hot-reload (fixed 2.2.29 for consolidation): commands live as children
// of parents (/mod ban), so reloading by flat name must swap the child
// module inside its parent — the old version looked only in
// client.commands (parents + standalones) and replaced the whole entry
// with the flat module, breaking the parent. Accepts the flat name
// (ban), the consolidated path (mod ban, birthday set), a standalone
// (norse), or a context menu by file name (bookmark-message) or display
// name (Bookmark message). Resolution goes through commandCatalog()
// (2.2.38): the context menus could never reload before, because their
// data.name ('Bookmark message') never matched a filename on disk.
// Only the command file is re-required; utils it imports stay cached, and
// slash-command definitions still need `npm run deploy` to change.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('reload')
    .setDescription('Owner only: hot-reload a command file without restarting.')
    .addStringOption((o) => o.setName('command').setDescription('Flat name (ban), path (mod ban), standalone (norse), or context menu (bookmark-message)').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const input = interaction.options.getString('command').toLowerCase().trim().replace(/^\//, '');
    const parts = input.split(/\s+/);

    // Resolve against the catalog: toggle key (file base name), flat
    // name, or display path. A lifted child's path (birthday set) is
    // not its displayName (birthday), so parent + subcommand pairs are
    // also matched against the parent's loaded children.
    let entry = commandCatalog().find((e) =>
      e.toggleKey === input
      || e.flatName.toLowerCase() === input
      || e.displayName.toLowerCase() === input);
    let parent = null;
    let childKey = null;
    if (!entry && parts.length === 2) {
      const candidate = interaction.client.commands.get(parts[0]);
      if (candidate?.isParent && candidate.children.has(parts[1])) {
        parent = candidate;
        childKey = parts[1];
        const flatName = candidate.children.get(childKey).flatName;
        entry = commandCatalog().find((e) => e.flatName === flatName);
      }
    }
    if (!entry) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Reload failed', `No loaded command matches \`${input}\`. Use the flat name (e.g. \`ban\`), \`mod ban\`, a standalone name, or \`bookmark-message\`.`)] });
    }
    if (entry.parent && !parent) {
      parent = interaction.client.commands.get(entry.parent);
      // A lifted child registers one key per subcommand, all pointing at
      // the same entry object — updating it once updates every key.
      for (const [key, child] of parent?.children || []) {
        if (child.flatName === entry.flatName) { childKey = key; break; }
      }
      if (!childKey) parent = null;
    }

    const filePath = path.join(__dirname, '..', entry.folder, entry.file);
    try {
      delete require.cache[require.resolve(filePath)];
      const fresh = require(filePath);
      if (!fresh?.data?.name || typeof fresh.execute !== 'function') throw new Error('File does not export { data, execute }.');
      if (parent && childKey) {
        const child = parent.children.get(childKey);
        child.module = fresh;
        child.perms = fresh.data.toJSON().default_member_permissions ?? null;
      } else {
        interaction.client.commands.set(fresh.data.name, fresh);
      }
      const label = entry.type !== 1
        ? entry.flatName
        : (parts.length === 2 && parent && childKey ? `/${parent.data.name} ${childKey}` : `/${entry.displayName}`);
      return interaction.reply({ ephemeral, embeds: [successEmbed('Command reloaded', `\`${label}\` was reloaded from \`${path.relative(process.cwd(), filePath)}\`. Note: slash-command *definitions* still need \`npm run deploy\` to update on Discord, and shared utils stay cached until restart.`)] });
    } catch (err) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Reload failed', `\`${err.message}\``)] });
    }
  },
};
