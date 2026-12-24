const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { formatErrorContext } = require('../../utils/formatErrorContext');
const staff = require('../../utils/staff');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder().setName('error').setDescription('Staff only: show full details of one error log entry.')
    .addIntegerOption((o) => o.setName('id').setDescription('Error log ID (from /staff errors)').setRequired(true)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await staff.isStaff(interaction.user.id))) return interaction.reply({ephemeral, embeds: [errorEmbed('Staff only', 'This command is for the bot owner and approved staff.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Error logs are stored in MySQL (error_logs).')] });
    const rows = await db.query('SELECT * FROM error_logs WHERE id = ?', [interaction.options.getInteger('id')]);
    const r = rows?.[0];
    if (!r) return interaction.reply({ephemeral, embeds: [errorEmbed('Not found', 'No error log with that ID.')] });
    // 2.0.0 (H-01/L-20): error_logs.context is a JSON column, so mysql2
    // returns it already parsed — JSON.parse(object) threw and the empty
    // catch swallowed it, silently omitting the Context section. Use the
    // same formatter the dashboard error page uses.
    const context = formatErrorContext(r.context) || '';
    const desc = `**Level:** ${r.level} · **Shard:** ${r.shard_id ?? '—'} · **Guild:** ${r.guild_id || '—'}\n**Command/event:** ${r.command_name || '—'} · **User:** ${r.user_id || '—'}\n**When:** <t:${Math.floor(new Date(r.created_at).getTime() / 1000)}:F>\n**Resolved:** ${r.resolved ? `yes (by ${r.resolved_by || '?'})` : 'no'}\n\n**Message:** ${r.message}`.slice(0, 1500)
      + (r.stack ? `\n\n**Stack:**\n\`\`\`\n${r.stack.slice(0, 1200)}\n\`\`\`` : '')
      + (context ? `\n\n**Context:**\n\`\`\`json\n${context.slice(0, 800)}\n\`\`\`` : '');
    return interaction.reply({ephemeral, embeds: [infoEmbed(`Error #${r.id}`, desc.slice(0, 4000))] });
  },
};
