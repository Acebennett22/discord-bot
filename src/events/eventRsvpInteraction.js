// Event RSVP buttons — customId event:<status>:<eventId>.
const { MessageFlags, Events } = require('discord.js');
const { errorEmbed, infoEmbed } = require('../utils/embeds');
const events = require('../utils/scheduledEvents');
const { ephemeralReplies } = require('../utils/ephemeral');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.isButton() || !interaction.customId.startsWith('event:')) return;
    const [, status, eventIdStr] = interaction.customId.split(':');
    const eventId = Number(eventIdStr);
    if (!['going', 'maybe', 'not_going'].includes(status) || !eventId) return;
    const event = await events.getEvent(eventId).catch(() => null);
    if (!event || event.guild_id !== interaction.guildId) return interaction.reply({ephemeral, embeds: [errorEmbed('Event not found', 'That event no longer exists.')] });
    if (event.status !== 'upcoming') return interaction.reply({ephemeral, embeds: [infoEmbed('Event closed', `**${event.title}** is ${event.status} — RSVPs are closed.`)] });
    await events.setRsvp(eventId, interaction.user.id, status).catch(() => null);
    await events.refreshEventMessage(interaction.client, event).catch(() => {});
    return interaction.reply({ embeds: [infoEmbed('RSVP saved', `You're marked **${events.RSVP_LABELS[status]}** for **${event.title}**.`)], ephemeral });
  },
};
