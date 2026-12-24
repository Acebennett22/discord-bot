const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const staff = require('../../utils/staff');
const { getRecentFlags } = require('../../utils/botTracker');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('botflags')
    .setDescription('Staff only: list recently flagged (suspected bot) accounts.')
    .addStringOption((o) => o.setName('status').setDescription('Filter by status').addChoices({ name: 'Open', value: 'open' }, { name: 'Reviewed', value: 'reviewed' }, { name: 'Cleared', value: 'cleared' })),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await staff.isStaff(interaction.user.id))) return interaction.reply({ephemeral, embeds: [errorEmbed('Staff only', 'This command is for the bot owner and approved staff.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Bot flags are stored in MySQL (bot_flags).')] });
    const status = interaction.options.getString('status');
    const rows = await getRecentFlags(interaction.guildId, 10, status);
    if (!rows.length) return interaction.reply({ephemeral, embeds: [infoEmbed('Bot flags', 'No flagged accounts match — clean slate. 🎉')] });
    const lines = rows.map((r) => {
      const when = Math.floor(new Date(r.flagged_at).getTime() / 1000);
      return `**<@${r.user_id}>** — score **${r.score}/100** · ${r.action_taken || 'flag'} · ${r.status} · <t:${when}:R>\n${(r.reason || '').slice(0, 180)}`;
    });
    return interaction.reply({ephemeral, embeds: [infoEmbed(`Bot flags (latest ${rows.length})`, `${lines.join('\n\n')}\n\nUse \`/staff botflag <user>\` for the full score breakdown, \`/staff botflag-clear <user>\` to clear a flag.`)] });
  },
};
