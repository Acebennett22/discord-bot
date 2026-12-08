const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../../utils/embeds');
const { filterMessages } = require('../../utils/purge');
const db = require('../../utils/database');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Delete a number of recent messages from this channel.')
    .addIntegerOption((o) => o.setName('amount').setDescription('Messages to delete (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const amount = interaction.options.getInteger('amount');
    if (!interaction.channel?.isTextBased?.() || typeof interaction.channel.messages?.fetch !== 'function') {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Clear failed', 'This command can only be used in a text channel.')] });
    }
    const fetched = await interaction.channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!fetched) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Clear failed', 'I could not read recent messages in this channel.')] });
    }
    // L-18: route through the same filterMessages helper as /purge — the
    // old bulkDelete(amount, true) deleted pinned messages and wrote no
    // audit record. Pinned and >14-day messages are skipped, not deleted.
    const { deletable, skippedOld, skippedPinned } = filterMessages(fetched, {});
    if (!deletable.length) {
      const why = [
        skippedOld.length ? `${skippedOld.length} matched but ${skippedOld.length === 1 ? 'is' : 'are'} older than 14 days (Discord will not bulk-delete them)` : null,
        skippedPinned.length ? `${skippedPinned.length} matched but ${skippedPinned.length === 1 ? 'is' : 'are'} pinned` : null,
      ].filter(Boolean).join('; ');
      return interaction.reply({ephemeral,
        embeds: [infoEmbed('Nothing to clear', why
          ? `No recent messages could be deleted. ${why}.`
          : 'No recent messages to delete.')],
      });
    }
    const toDelete = deletable.slice(0, amount);
    // Mark them bot-deleted first so anti-ghost-ping ignores the clear.
    const { markBotDeleted } = require('../../events/ghostPing');
    toDelete.forEach((m) => markBotDeleted(m.id));
    const deleted = await interaction.channel.bulkDelete(toDelete, true).catch(() => null);
    if (!deleted) return interaction.reply({ephemeral, embeds: [errorEmbed('Clear failed', 'I could not delete those messages (they may be older than 14 days).')] });
    // Audit log, same purge_logs row as /purge (filter 'clear' so the two
    // commands stay distinguishable). Best-effort if the DB is down.
    await db.query(
      'INSERT INTO purge_logs (guild_id, channel_id, moderator_id, count, filter, created_at) VALUES (?, ?, ?, ?, ?, NOW())',
      [interaction.guild.id, interaction.channel.id, interaction.user.id, deleted.size, 'clear'],
    ).catch(() => {});
    const skipped = [];
    if (skippedOld.length) skipped.push(`${skippedOld.length} older than 14 days`);
    if (skippedPinned.length) skipped.push(`${skippedPinned.length} pinned`);
    const skippedNote = skipped.length ? `\nSkipped: ${skipped.join(', ')} (Discord bulk-delete cannot remove them).` : '';
    return interaction.reply({ephemeral, embeds: [successEmbed('Messages cleared', `Deleted **${deleted.size}** message(s).${skippedNote}`)] });
  },
};
const { ephemeralReplies } = require('../../utils/ephemeral');
