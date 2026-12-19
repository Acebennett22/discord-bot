const { SlashCommandBuilder } = require('discord.js');
const path = require('path');
const fs = require('fs');
const { requireOwner } = require('../../utils/ownerCheck');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');

// Hot-reload (fixed 2.2.29 for consolidation): commands live as children
// of parents (/mod ban), so reloading by flat name must swap the child
// module inside its parent — the old version looked only in
// client.commands (parents + standalones) and replaced the whole entry
// with the flat module, breaking the parent. Accepts the flat name
// (ban), the parent/subcommand pair (mod ban), or a standalone (norse).
// Only the command file is re-required; utils it imports stay cached, and
// slash-command definitions still need `npm run deploy` to change.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('reload')
    .setDescription('Owner only: hot-reload a command file without restarting.')
    .addStringOption((o) => o.setName('command').setDescription('Flat name (ban), parent + subcommand (mod ban), or standalone (norse)').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const input = interaction.options.getString('command').toLowerCase().trim().replace(/^\//, '');
    const parts = input.split(/\s+/);

    // Resolve the target: { parent?, childKey?, flatName } or standalone.
    let parent = null;
    let childKey = null;
    let flatName = null;
    if (parts.length === 2) {
      parent = interaction.client.commands.get(parts[0]);
      if (parent?.isParent && parent.children.has(parts[1])) {
        childKey = parts[1];
        flatName = parent.children.get(childKey).flatName;
      }
    }
    if (!flatName) {
      const name = parts[parts.length - 1];
      for (const cmd of interaction.client.commands.values()) {
        if (!cmd.isParent) continue;
        for (const [key, child] of cmd.children) {
          if (child.flatName === name || key === name) { parent = cmd; childKey = key; flatName = child.flatName; break; }
        }
        if (flatName) break;
      }
      if (!flatName && interaction.client.commands.has(name)) flatName = name;
    }
    if (!flatName) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Reload failed', `No loaded command matches \`${input}\`. Use the flat name (e.g. \`ban\`), \`mod ban\`, or a standalone name.`)] });
    }

    // Find the file on disk by scanning the command folders.
    const commandsPath = path.join(__dirname, '..');
    let filePath = null;
    for (const folder of fs.readdirSync(commandsPath)) {
      const folderPath = path.join(commandsPath, folder);
      if (!fs.statSync(folderPath).isDirectory()) continue;
      const candidate = path.join(folderPath, `${flatName}.js`);
      if (fs.existsSync(candidate)) { filePath = candidate; break; }
    }
    if (!filePath) return interaction.reply({ ephemeral, embeds: [errorEmbed('Reload failed', `Could not find the file for \`${flatName}\` on disk.`)] });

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
      const label = parent && childKey ? `/${parent.data.name} ${childKey}` : `/${flatName}`;
      return interaction.reply({ ephemeral, embeds: [successEmbed('Command reloaded', `\`${label}\` was reloaded from \`${path.relative(process.cwd(), filePath)}\`. Note: slash-command *definitions* still need \`npm run deploy\` to update on Discord, and shared utils stay cached until restart.`)] });
    } catch (err) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Reload failed', `\`${err.message}\``)] });
    }
  },
};
