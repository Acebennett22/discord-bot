const { SlashCommandBuilder } = require('discord.js');
const tickets = require('../../utils/tickets');
const { getGuildSettings } = require('../../utils/guildSettings');
const { errorEmbed, infoEmbed, successEmbed } = require('../../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticket-close')
    .setDescription('Close this ticket (creator, support, or admin).')
    .addStringOption((o) => o.setName('reason').setDescription('Close reason')),
  async execute(interaction) {
    const ephemeral = false; // 2.1.8: ticket commands stay visible to everyone.
    const ticket = await tickets.getTicketByChannel(interaction.channelId);
    if (!ticket) return interaction.reply({ephemeral, embeds: [errorEmbed('Not a ticket', 'This command only works inside a ticket channel.')] });
    const settings = await getGuildSettings(interaction.guildId);
    if (!tickets.canManageTicket(interaction.member, ticket, settings)) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('No permission', 'Only the ticket creator, support staff, or an admin can close this ticket.')] });
    }
    await interaction.deferReply({ ephemeral });
    // 2.0.0 (M-07/M-10): closeTicket reports a double-close or a failed
    // transcript instead of silently re-doing the whole close.
    const result = await tickets.closeTicket(interaction, interaction.channel, ticket, interaction.options.getString('reason'), interaction.user);
    if (result?.alreadyClosed) return interaction.editReply({ephemeral, embeds: [infoEmbed('Already closed', 'This ticket was already closed.')] });
    if (result?.transcriptFailed) return interaction.editReply({ephemeral, embeds: [successEmbed('Ticket closed', '🔒 Ticket closed, but the transcript failed to generate — the channel was kept so nothing is lost.')] });
    return interaction.editReply({ephemeral, embeds: [successEmbed('Ticket closed', '🔒 Transcript generated — the channel will be deleted in 60 seconds unless reopened.')] });
  },
};
