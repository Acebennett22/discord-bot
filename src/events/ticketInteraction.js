// Handles ticket buttons + modals (separate listener from interactionCreate,
// which only handles slash commands).
const {
  Events, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder,
  PermissionsBitField,
} = require('discord.js');
const tickets = require('../utils/tickets');
const { getGuildSettings } = require('../utils/guildSettings');
const { successEmbed, errorEmbed, infoEmbed } = require('../utils/embeds');
const db = require('../utils/database');
const errorLogger = require('../utils/errorLogger');

// 2.2.30: ticket failures that used to escape uncaught (error #9577 —
// Missing Permissions with no context, user left on "thinking…") are
// logged to the dashboard error log with enough context to diagnose:
// guild, customId, category, support role, and the acting user. Logging
// must never break the error reply, so failures here are swallowed.
async function logTicketFailure(interaction, stage, err, extra = {}) {
  await errorLogger.log({
    level: 'error',
    guildId: interaction.guildId,
    userId: interaction.user?.id,
    commandName: 'ticketInteraction',
    message: `Ticket ${stage} failed: ${err?.message || err}`,
    stack: err?.stack,
    context: {
      stage,
      guildId: interaction.guildId || null,
      guildName: interaction.guild?.name || null,
      customId: interaction.customId || null,
      userId: interaction.user?.id || null,
      channelId: interaction.channelId || null,
      ...extra,
    },
  }).catch(() => {});
}

function modalInput(id, label, style = TextInputStyle.Short, required = true) {
  return new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required),
  );
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    const ephemeral = false; // 2.1.8: ticket commands stay visible to everyone.
    const client = interaction.client;

    // --- Create Ticket button -> subject modal (default panel or a
    // multi-panel button: ticket_create:<panelId>) ---
    if (interaction.isButton() && (interaction.customId === 'ticket_create' || interaction.customId.startsWith('ticket_create:'))) {
      const panelId = interaction.customId.includes(':') ? interaction.customId.split(':')[1] : null;
      const modal = new ModalBuilder().setCustomId(panelId ? `ticket_create_modal:${panelId}` : 'ticket_create_modal').setTitle('Create a Ticket');
      modal.addComponents(modalInput('subject', 'Subject / reason for your ticket', TextInputStyle.Short, true));
      return interaction.showModal(modal).catch(() => {});
    }

    // --- Ticket control buttons (in the ticket channel) ---
    if (interaction.isButton() && ['ticket_close', 'ticket_claim', 'ticket_add_user'].includes(interaction.customId)) {
      const ticket = await tickets.getTicketByChannel(interaction.channelId);
      const settings = await getGuildSettings(interaction.guildId);
      if (!ticket) return interaction.reply({ embeds: [errorEmbed('Not a ticket', 'This channel is not a ticket.')], ephemeral }).catch(() => {});
      // 2.0.0 (L-08): claiming is staff/admin only, like /ticket-claim —
      // the ticket creator may close it, but cannot claim their own ticket.
      if (interaction.customId === 'ticket_claim') {
        if (!tickets.isSupport(interaction.member, ticket, settings)) {
          return interaction.reply({ embeds: [errorEmbed('No permission', 'Only support staff or an admin can claim a ticket.')], ephemeral }).catch(() => {});
        }
        if (ticket.status !== 'open') {
          return interaction.reply({ embeds: [infoEmbed('Already claimed', ticket.status === 'claimed' ? 'This ticket has already been claimed.' : 'This ticket is closed.')], ephemeral }).catch(() => {});
        }
        if (db.isEnabled()) {
          await db.query("UPDATE tickets SET claimed_by = ?, status = 'claimed' WHERE id = ? AND status = 'open'", [interaction.user.id, ticket.id]);
        }
        return interaction.reply({ephemeral, embeds: [successEmbed('Ticket claimed', `🙋 ${interaction.user} has claimed this ticket.`)] }).catch(() => {});
      }
      if (!tickets.canManageTicket(interaction.member, ticket, settings)) {
        return interaction.reply({ embeds: [errorEmbed('No permission', 'Only the ticket creator, support staff, or an admin can do that.')], ephemeral }).catch(() => {});
      }
      if (interaction.customId === 'ticket_close') {
        const modal = new ModalBuilder().setCustomId('ticket_close_modal').setTitle('Close Ticket');
        modal.addComponents(modalInput('reason', 'Close reason (optional)', TextInputStyle.Short, false));
        return interaction.showModal(modal).catch(() => {});
      }
      if (interaction.customId === 'ticket_add_user') {
        const modal = new ModalBuilder().setCustomId('ticket_add_user_modal').setTitle('Add User to Ticket');
        modal.addComponents(modalInput('user', 'User ID or @mention', TextInputStyle.Short, true));
        return interaction.showModal(modal).catch(() => {});
      }
    }

    // --- Reopen button (in the ticket log channel) ---
    if (interaction.isButton() && interaction.customId.startsWith('ticket_reopen:')) {
      const channelId = interaction.customId.split(':')[1];
      const channel = interaction.guild.channels.cache.get(channelId)
        || await interaction.guild.channels.fetch(channelId).catch(() => null);
      if (!channel) return interaction.reply({ embeds: [errorEmbed('Not found', 'That ticket channel no longer exists.')], ephemeral }).catch(() => {});
      const ticket = await tickets.getTicketByChannel(channelId);
      const settings = await getGuildSettings(interaction.guildId);
      if (!tickets.isSupport(interaction.member, ticket, settings)) {
        return interaction.reply({ embeds: [errorEmbed('No permission', 'Only support staff or an admin can reopen a ticket.')], ephemeral }).catch(() => {});
      }
      let reopenResult;
      try {
        reopenResult = await tickets.reopenTicket(channel, ticket, interaction.user, { customId: interaction.customId });
      } catch (err) {
        await logTicketFailure(interaction, 'reopen', err, {
          channelId, ticketId: ticket?.id || null,
          categoryId: channel.parentId || null,
          supportRoleId: settings.ticketSupportRoleId || null,
        });
        return interaction.reply({ embeds: [errorEmbed('Reopen failed', `Could not reopen <#${channelId}>: ${err.message}. The failure was logged for staff.`)], ephemeral }).catch(() => {});
      }
      if (reopenResult?.announcementFailed) {
        return interaction.reply({ephemeral, embeds: [infoEmbed('Ticket reopened', `🔓 Ticket <#${channelId}> reopened, but the announcement message in it failed to send — the failure was logged for staff.`)] }).catch(() => {});
      }
      return interaction.reply({ephemeral, embeds: [successEmbed('Ticket reopened', `🔓 Ticket <#${channelId}> reopened.`)] }).catch(() => {});
    }

    // --- Modals ---
    if (interaction.isModalSubmit() && (interaction.customId === 'ticket_create_modal' || interaction.customId.startsWith('ticket_create_modal:'))) {
      const panelId = interaction.customId.includes(':') ? interaction.customId.split(':')[1] : null;
      const subject = interaction.fields.getTextInputValue('subject');
      const createEphemeral = true; // 2.2.3: the ticket-creation response is hidden.
      await interaction.deferReply({ ephemeral: createEphemeral }).catch(() => {});
      const settings = await getGuildSettings(interaction.guildId);
      // 2.0.0 (L-05): one open ticket per user per guild — point at the
      // existing one instead of opening another channel.
      const existing = await tickets.getOpenTicketForUser(interaction.guildId, interaction.user.id);
      if (existing?.channel_id) {
        return interaction.editReply({ephemeral: createEphemeral, embeds: [infoEmbed('Ticket already open', `You already have an open ticket: <#${existing.channel_id}>. Please use that one instead of opening another.`)] });
      }
      // Multi-panel (1.11.5): the panel's own category/staff role win.
      let panel = null;
      let channelOpts = {};
      if (panelId) {
        panel = await tickets.getPanel(interaction.guildId, panelId);
        if (!panel) return interaction.editReply({ephemeral: createEphemeral, embeds: [errorEmbed('Panel gone', 'That ticket panel no longer exists — ask an admin to post a new one.')] }).catch(() => {});
        channelOpts = { categoryId: panel.category_id, supportRoleId: panel.staff_role_id };
      }
      // 2.2.30: channel creation (category + permission overwrites,
      // incl. the support role) is a known Missing Permissions spot —
      // catch it, log the resolved category/support role, and tell the
      // user instead of hanging on the deferred reply.
      const categoryId = channelOpts.categoryId || settings.ticketCategoryId || null;
      const supportRoleId = channelOpts.supportRoleId || settings.ticketSupportRoleId || null;
      let channel;
      try {
        channel = await tickets.createTicketChannel(interaction.guild, interaction.user, subject, settings, channelOpts);
      } catch (err) {
        await logTicketFailure(interaction, 'channel-create', err, {
          panelId: panel ? panel.id : null, categoryId, supportRoleId,
        });
        return interaction.editReply({ephemeral: createEphemeral, embeds: [errorEmbed('Ticket failed', `Could not create your ticket channel: ${err.message}. The failure was logged — please let staff know.`)] }).catch(() => {});
      }
      const ticket = await tickets.createTicketRecord(interaction.guildId, channel.id, interaction.user.id, subject, panel ? panel.id : null);
      // 1.16.21: ping the panel's configured roles (else the global
      // ticket ping roles for the default panel) in the new ticket
      // channel. Only roles that still exist in the guild are pinged.
      const pingRoleIds = tickets.resolveTicketPingRoles(panel, settings);
      const roleMentions = await tickets.buildTicketPingMentions(interaction.guild, pingRoleIds);
      const openContent = [`<@${interaction.user.id}>`, ...roleMentions].join(' ');
      // 2.2.30: if the opening message fails, the ticket still exists —
      // log it with context and say so, rather than hanging or claiming
      // full success.
      try {
        await channel.send({ content: openContent, embeds: [tickets.ticketOpenEmbed(ticket, interaction.user.tag)], components: [tickets.ticketControlRow()] });
      } catch (err) {
        await logTicketFailure(interaction, 'opening-send', err, {
          panelId: panel ? panel.id : null, categoryId, supportRoleId,
          channelId: channel.id, ticketId: ticket?.id || null,
        });
        return interaction.editReply({ephemeral: createEphemeral, embeds: [errorEmbed('Ticket created — opening message failed', `🎫 Your ticket channel is ready: <#${channel.id}>, but the opening message could not be sent (${err.message}). The failure was logged for staff — please describe your issue in the channel.`)] }).catch(() => {});
      }
      return interaction.editReply({ephemeral: createEphemeral, embeds: [successEmbed('Ticket created', `🎫 Your ticket is ready: <#${channel.id}>`)] }).catch(() => {});
    }

    if (interaction.isModalSubmit() && interaction.customId === 'ticket_close_modal') {
      const reason = interaction.fields.getTextInputValue('reason') || 'No reason given';
      const ticket = await tickets.getTicketByChannel(interaction.channelId);
      // 2.0.0 (M-07): the modal submit is a separate interaction — re-check
      // permission and ticket state here, not just when the button was shown.
      const settings = await getGuildSettings(interaction.guildId);
      if (!ticket) return interaction.reply({ embeds: [errorEmbed('Not a ticket', 'This channel is not a ticket.')], ephemeral }).catch(() => {});
      if (!tickets.canManageTicket(interaction.member, ticket, settings)) {
        return interaction.reply({ embeds: [errorEmbed('No permission', 'Only the ticket creator, support staff, or an admin can close this ticket.')], ephemeral }).catch(() => {});
      }
      await interaction.deferReply({ ephemeral }).catch(() => {});
      const result = await tickets.closeTicket(interaction, interaction.channel, ticket, reason, interaction.user);
      if (result?.alreadyClosed) return interaction.editReply({ephemeral, embeds: [infoEmbed('Already closed', 'This ticket was already closed.')] }).catch(() => {});
      if (result?.transcriptFailed) return interaction.editReply({ephemeral, embeds: [successEmbed('Ticket closed', '🔒 Ticket closed, but the transcript failed to generate — the channel was kept so nothing is lost.')] }).catch(() => {});
      return interaction.editReply({ephemeral, embeds: [successEmbed('Ticket closed', '🔒 Transcript generated — the channel will be deleted in 60 seconds unless reopened.')] }).catch(() => {});
    }

    if (interaction.isModalSubmit() && interaction.customId === 'ticket_add_user_modal') {
      const raw = interaction.fields.getTextInputValue('user');
      const userId = raw.replace(/[^0-9]/g, '');
      const user = await client.users.fetch(userId).catch(() => null);
      if (!user) return interaction.reply({ embeds: [errorEmbed('User not found', 'Could not find that user — use their user ID or @mention.')], ephemeral }).catch(() => {});
      // 2.2.30: the overwrite edit is a known Missing Permissions spot
      // (e.g. role hierarchy) — catch, log with context, reply for real.
      try {
        await interaction.channel.permissionOverwrites.edit(userId, {
          ViewChannel: true, SendMessages: true, ReadMessageHistory: true,
        });
      } catch (err) {
        const settings = await getGuildSettings(interaction.guildId).catch(() => ({}));
        await logTicketFailure(interaction, 'add-user-overwrite', err, {
          targetUserId: userId,
          categoryId: interaction.channel.parentId || settings.ticketCategoryId || null,
          supportRoleId: settings.ticketSupportRoleId || null,
        });
        return interaction.reply({ embeds: [errorEmbed('Add user failed', `Could not add ${user} to this ticket: ${err.message}. The failure was logged for staff.`)], ephemeral }).catch(() => {});
      }
      return interaction.reply({ephemeral, embeds: [successEmbed('User added', `➕ ${user} was added to this ticket.`)] }).catch(() => {});
    }
  },
};
