const { SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const { validId } = require('../../utils/blacklist');
const { purgeGuildData } = require('../../utils/guildData');
const { ephemeralReplies } = require('../../utils/ephemeral');

// Immediate guild-data purge (public hosting / privacy requests):
// deletes the guild's rows across every guild_id table, child tables,
// transcript/backup/avatar files, and warns.json keys. Blacklist and
// global feature suggestions survive (see utils/guildData.js).
// Requires confirm:true — this cannot be undone.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('purge-guild')
    .setDescription('Owner only: permanently purge all stored data for a server ID.')
    .addStringOption((o) => o.setName('guild_id').setDescription('Discord server ID to purge').setRequired(true))
    .addBooleanOption((o) => o.setName('confirm').setDescription('Must be true — this permanently deletes the server data').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    const guildId = interaction.options.getString('guild_id').trim();
    if (!validId(guildId)) return interaction.reply({ ephemeral, embeds: [errorEmbed('Invalid ID', 'Enter a valid Discord server ID (17–20 digits).')] });
    if (!interaction.options.getBoolean('confirm')) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Not confirmed', 'Set confirm to true to permanently purge that server\'s data.')] });
    }
    if (guildId === interaction.guildId) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Refused', 'That is this server — purge a departed server, or run it from elsewhere.')] });
    }
    await interaction.deferReply({ ephemeral });
    const result = await purgeGuildData(guildId);
    return interaction.editReply({ embeds: [successEmbed('Guild data purged', `Server \`${guildId}\`: **${result.rows}** rows across **${result.tables}** tables and **${result.files}** files deleted. Blacklist/global records kept.`)] });
  },
};
