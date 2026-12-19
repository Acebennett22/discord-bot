const { SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { infoEmbed } = require('../../utils/embeds');
const { listBlacklists } = require('../../utils/blacklist');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('blacklist-list')
    .setDescription('Owner only: list blacklisted servers and users.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const { guilds, users } = await listBlacklists();
    const fmt = (rows, key) => rows.length
      ? rows.slice(0, 20).map((r) => `\`${r[key]}\`${r.reason ? ` — ${r.reason}` : ''}`).join('\n')
        + (rows.length > 20 ? `\n…and ${rows.length - 20} more (dashboard Staff → Blacklist)` : '')
      : 'None.';
    return interaction.reply({
      ephemeral,
      embeds: [infoEmbed('Blacklists', `**Servers (${guilds.length})**\n${fmt(guilds, 'guild_id')}\n\n**Users (${users.length})**\n${fmt(users, 'user_id')}`)],
    });
  },
};
