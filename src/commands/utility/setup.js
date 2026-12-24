const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, infoEmbed } = require('../../utils/embeds');
const config = require('../../utils/config');
const { wizardUrl } = require('../../utils/setupWizard');
const { setGuildSettings } = require('../../utils/guildSettings');
const { resolveLogChannel } = require('../../utils/logChannels');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Open the guided setup wizard, or set welcome/log/ticket channels (admin only).')
    .addChannelOption((o) => o.setName('welcome_channel').setDescription('Channel for welcome messages'))
    .addChannelOption((o) => o.setName('log_channel').setDescription('Channel for moderation logs'))
    .addChannelOption((o) => o.setName('ticket_category').setDescription('Category new ticket channels are created under'))
    .addChannelOption((o) => o.setName('ticket_log_channel').setDescription('Channel for ticket transcripts/close logs'))
    .addRoleOption((o) => o.setName('ticket_support_role').setDescription('Role that can see and claim tickets'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const patch = {};
    const welcome = interaction.options.getChannel('welcome_channel');
    const log = interaction.options.getChannel('log_channel');
    const cat = interaction.options.getChannel('ticket_category');
    const tlog = interaction.options.getChannel('ticket_log_channel');
    const role = interaction.options.getRole('ticket_support_role');
    if (welcome) patch.welcomeChannelId = welcome.id;
    if (log) patch.logChannelId = log.id;
    if (cat) patch.ticketCategoryId = cat.id;
    if (tlog) patch.ticketLogChannelId = tlog.id;
    if (role) patch.ticketSupportRoleId = role.id;
    if (!Object.keys(patch).length) {
      // 3.1.1: no options = point at the dashboard setup wizard, which
      // walks through every feature step by step (each step skippable,
      // progress saved per server). A top-level /setup command can't
      // exist alongside this one — the flat name 'setup' is already
      // taken by this command (/utility setup), and consolidation
      // refuses duplicate flat names — so the wizard hangs off here.
      const url = wizardUrl(config.dashboard?.publicUrl, interaction.guildId);
      const link = url.startsWith('http') ? `[Open the setup wizard](${url})` : `Open the setup wizard on the dashboard: \`${url}\``;
      return interaction.reply({ephemeral, embeds: [infoEmbed('🧙 Server setup wizard', `${link}\n\nIt walks through welcome messages, logging, automod, tickets, leveling, reaction roles, suggestions, birthdays, starboard, temp voice, verification, and feature toggles — every step skippable, and you can leave and resume where you left off.\n\nOr set the basics right here, e.g. /utility setup welcome_channel:#general log_channel:#mod-logs`)] });
    }
    const { saved, settings } = await setGuildSettings(interaction.guildId, patch);
    // 1.16.20: show the effective log channels (per-type, else master).
    const logChannelId = await resolveLogChannel(interaction.guildId, 'moderation');
    const ticketLogChannelId = await resolveLogChannel(interaction.guildId, 'ticket');
    const lines = [
      `Welcome channel: ${settings.welcomeChannelId ? `<#${settings.welcomeChannelId}>` : 'not set'}`,
      `Log channel: ${logChannelId ? `<#${logChannelId}>` : 'not set'}`,
      `Ticket category: ${settings.ticketCategoryId ? `<#${settings.ticketCategoryId}>` : 'not set'}`,
      `Ticket log channel: ${ticketLogChannelId ? `<#${ticketLogChannelId}>` : 'not set'}`,
      `Ticket support role: ${settings.ticketSupportRoleId ? `<@&${settings.ticketSupportRoleId}>` : 'not set'}`,
    ];
    if (!saved) lines.push('\n⚠️ MySQL is not connected, so these settings are only kept in memory for this run — connect the database to make /utility setup permanent.');
    return interaction.reply({ephemeral,  embeds: [successEmbed('Server setup saved', lines.join('\n'))] });
  },
};
