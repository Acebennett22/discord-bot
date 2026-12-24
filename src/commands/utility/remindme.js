const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { parseTime, discordTimestamp } = require('../../utils/timeParse');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('remindme')
    .setDescription('Set a personal reminder — I\'ll DM you when it\'s due.')
    .addStringOption((o) => o.setName('time').setDescription('When: "in 2h", "tomorrow 9am", or "2026-11-14 15:00"').setRequired(true))
    .addStringOption((o) => o.setName('text').setDescription('What to remind you about').setRequired(true).setMaxLength(1000)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Reminders only work in a server.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database offline', 'The database is not connected, so reminders can\'t be set right now.')] });
    const remindAt = parseTime(interaction.options.getString('time'));
    if (!remindAt) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Bad time', 'I couldn\'t understand that time. Try "in 2h", "tomorrow 9am", or "2026-11-14 15:00" — it must be in the future.')] });
    }
    const text = interaction.options.getString('text');
    const pending = await db.query('SELECT COUNT(*) AS n FROM reminders WHERE guild_id = ? AND user_id = ? AND sent = 0', [interaction.guildId, interaction.user.id]).catch(() => null);
    if (pending?.[0]?.n >= 25) return interaction.reply({ ephemeral, embeds: [errorEmbed('Too many reminders', 'You already have 25 pending reminders in this server — cancel some first.')] });
    const result = await db.query(
      'INSERT INTO reminders (guild_id, user_id, channel_id, text, remind_at) VALUES (?, ?, ?, ?, ?)',
      [interaction.guildId, interaction.user.id, interaction.channelId, text, remindAt],
    );
    return interaction.reply({ephemeral, embeds: [successEmbed('Reminder set', `I'll remind you ${discordTimestamp(remindAt)}:\n> ${text.slice(0, 500)}\n\nI'll DM you — if your DMs are closed, I'll post it in this channel instead. (Reminder #${result.insertId})`)] });
  },
};
