const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const slowmode = require('../../utils/slowmode');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Set slowmode right now, or list the day/night schedules.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels) // before subcommands (loader-safe order)
    .addSubcommand((s) => s.setName('set').setDescription('Set slowmode right now.')
      .addIntegerOption((o) => o.setName('seconds').setDescription('Seconds between messages (0 = off)').setRequired(true).setMinValue(0).setMaxValue(21600))
      .addChannelOption((o) => o.setName('channel').setDescription('Channel (defaults to this one)')))
    .addSubcommand((s) => s.setName('list').setDescription('List slowmode schedules in this server.')),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Slowmode schedules need MySQL.')] });
    if (!interaction.memberPermissions?.has('ManageChannels')) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Admin only', 'You need Manage Channels to use slowmode settings.')] });
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      const rows = await slowmode.listSchedules(interaction.guildId);
      if (!rows.length) return interaction.reply({ephemeral, embeds: [infoEmbed('⏱️ Slowmode schedules', 'No slowmode schedules set. Use /mod slowmode-schedule to add one.')] });
      const lines = rows.map((r) => `<#${r.channel_id}> — day **${r.day_seconds}s** · night **${r.night_seconds}s** (${r.night_start_hour}:00–${r.night_end_hour}:00)`);
      return interaction.reply({ephemeral, embeds: [infoEmbed('⏱️ Slowmode schedules', lines.join('\n'))] });
    }
    // set
    const seconds = interaction.options.getInteger('seconds');
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    if (typeof channel.setRateLimitPerUser !== 'function') return interaction.reply({ephemeral, embeds: [errorEmbed('Not a text channel', 'Slowmode only works in text channels.')] });
    await channel.setRateLimitPerUser(seconds, `Set by ${interaction.user.tag}`).catch(() => null);
    return interaction.reply({ephemeral, embeds: [successEmbed('Slowmode set', seconds === 0 ? `Slowmode is now **off** in <#${channel.id}>.` : `Slowmode in <#${channel.id}> is now **${seconds} seconds** between messages.`)] });
  },
};
