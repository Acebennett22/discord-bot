// Ticket rating buttons + comment modal — customIds trating:<ticketId>:<stars>,
// trating-addcomment:<ticketId>:<stars>, trating-comment:<ticketId>:<stars>.
const { Events } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const ratings = require('../utils/ticketRatings');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
    const ephemeral = false; // 2.1.8: ticket commands stay visible to everyone.
    if (interaction.isButton() && interaction.customId.startsWith('trating-addcomment:')) {
      const [, ticketIdStr, starsStr] = interaction.customId.split(':');
      return interaction.showModal(ratings.commentModal(Number(ticketIdStr), Number(starsStr))).catch(() => {});
    }
    if (interaction.isButton() && interaction.customId.startsWith('trating:')) {
      const [, ticketIdStr, starsStr] = interaction.customId.split(':');
      const ticketId = Number(ticketIdStr);
      const stars = Number(starsStr);
      if (!ticketId || stars < 1 || stars > 5) return;
      // 2.0.0 (H-05): saveRating resolves the guild from the ticket (the
      // buttons live in a DM, guildId is null) and rejects non-creators.
      // Never thank the user for a rating that did not save.
      const saved = await ratings.saveRating(ticketId, interaction.guildId, interaction.user.id, stars, null).catch(() => false);
      if (!saved) {
        return interaction.reply({
          embeds: [errorEmbed("Couldn't save that rating", 'This ticket wasn\'t found, or it isn\'t yours — only the person who opened the ticket can rate it.')],
          ephemeral,
        }).catch(() => {});
      }
      return interaction.reply({
        embeds: [successEmbed('Thanks for rating!', `You rated your ticket ${'⭐'.repeat(stars)} (${stars}/5).`)],
        components: [ratings.commentRow(ticketId, stars)],
        ephemeral,
      }).catch(() => {});
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith('trating-comment:')) {
      const [, ticketIdStr, starsStr] = interaction.customId.split(':');
      const ticketId = Number(ticketIdStr);
      const stars = Number(starsStr);
      const comment = interaction.fields.getTextInputValue('comment') || '';
      // 2.0.0 (H-05): same as the button path — don't claim a comment saved
      // when the rating row never landed.
      const saved = await ratings.saveRating(ticketId, interaction.guildId, interaction.user.id, stars, comment || null).catch(() => false);
      if (!saved) {
        return interaction.reply({ embeds: [errorEmbed("Couldn't save that rating", 'This ticket wasn\'t found, or it isn\'t yours — only the person who opened the ticket can rate it.')], ephemeral }).catch(() => {});
      }
      return interaction.reply({ embeds: [successEmbed('Comment saved', comment ? 'Thanks — your comment was added to the rating.' : 'Rating saved.')], ephemeral }).catch(() => {});
    }
  },
};
