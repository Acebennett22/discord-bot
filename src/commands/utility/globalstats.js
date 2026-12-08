const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { requireOwner } = require('../../utils/ownerCheck');
const db = require('../../utils/database');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('globalstats').setDescription('Owner only: global totals across all servers.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'MySQL is not connected, so global stats are unavailable.')] });
    const stats = await db.getGlobalStats();
    if (!stats) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Could not read stats from MySQL right now.')] });
    return interaction.reply({ephemeral, embeds: [infoEmbed('Global statistics', [
      `**Total commands used:** ${stats.totalCommands}`,
      `**Successful:** ${stats.successes}`,
      `**Songs played:** ${stats.songsPlayed}`,
      `**Guilds tracked:** ${stats.guilds} · **Users tracked:** ${stats.users}`,
      '',
      '**Top commands:**',
      stats.topCommands.length ? stats.topCommands.map((c, i) => `**${i + 1}.** /${c.command_name} — ${c.uses}`).join('\n') : 'None yet.',
    ].join('\n'))] });
  },
};
