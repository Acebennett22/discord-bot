const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { statsEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { parseJsonObject } = require('../../utils/jsonColumns');
const { discordTimestamp } = require('../../utils/timeParse');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('schedule-list')
    .setDescription('Admin only: list pending scheduled messages.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Scheduled messages only work in a server.')] });
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Admin only', 'You need the Manage Server permission to list scheduled messages.')] });
    }
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database offline', 'The database is not connected right now.')] });
    const rows = await db.query('SELECT * FROM scheduled_messages WHERE guild_id = ? AND sent = 0 ORDER BY send_at LIMIT 20', [interaction.guildId]) || [];
    if (!rows.length) return interaction.reply({ephemeral, embeds: [statsEmbed('Scheduled messages', 'Nothing scheduled — use /tools schedule to add one, or the dashboard Scheduled tab for daily/weekly announcements.')] });
    const lines = rows.map((r) => {
      // 2.0.0 (H-01): mysql2 returns the JSON column already parsed — a
      // bare JSON.parse() threw and every scheduled embed previewed as
      // "(embed)".
      const preview = r.content || parseJsonObject(r.embed_json).title || '(embed)';
      // 3.1.0: recurring/paused rows managed from the dashboard.
      const repeat = r.recurrence && r.recurrence !== 'once' ? ` · ${r.recurrence} (${r.timezone || 'UTC'})` : '';
      const paused = r.paused ? ' · ⏸️ paused' : '';
      return `**#${r.id}** — <#${r.channel_id}> — ${discordTimestamp(r.send_at)}${repeat}${paused}\n> ${String(preview).slice(0, 120)}`;
    });
    return interaction.reply({ephemeral, embeds: [statsEmbed(`Scheduled messages (${rows.length})`, lines.join('\n\n').slice(0, 4000))] });
  },
};
