const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const staff = require('../../utils/staff');
const { runBackup } = require('../../../scripts/backup-db');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('backup').setDescription('Owner only: run a database backup right now.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!staff.isOwner(interaction.user.id)) return interaction.reply({ embeds: [errorEmbed('Owner only', 'Only the bot owner can run backups.')], ephemeral });
    await interaction.deferReply({ ephemeral });
    const result = await runBackup();
    if (!result.ok) return interaction.editReply({ephemeral, embeds: [errorEmbed('Backup failed', result.error)] });
    return interaction.editReply({ephemeral, embeds: [successEmbed('Backup complete', `**File:** \`${result.filename}\`\n**Size:** ${(result.sizeBytes / 1024).toFixed(1)} KB\nSaved to \`backups/\` and logged in backup_logs. Older backups beyond the 30-day retention were pruned.`)] });
  },
};
