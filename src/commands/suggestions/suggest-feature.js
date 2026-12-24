const { SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');

// /suggest feature (2.2.31): suggest a feature for Oracle Raven itself
// (the plain /suggest is for ideas for this server). Lands in
// feature_suggestions, posts as a voting embed to EVERY server with a
// suggestions channel configured (3.1.0 fan-out), and shows on the
// dashboard /suggest page where anyone logged in can vote too.
// Modal submit + vote buttons: src/events/featureSuggestionInteraction.js.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('suggest-feature')
    .setDescription('Suggest a feature for Oracle Raven (modal: title + details).'),
  async execute(interaction) {
    const modal = new ModalBuilder().setCustomId('feature_suggest_submit').setTitle('Suggest a bot feature');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('title')
          .setLabel('Feature title')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(120)
          .setPlaceholder('One short line, e.g. Birthday reminders in DMs'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('category')
          .setLabel('Category (command/dashboard/music/…)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setMaxLength(20)
          .setPlaceholder('command, dashboard, music, moderation, fun, or other'),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('details')
          .setLabel('Details')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(2000)
          .setPlaceholder('What should it do, and why would it help?'),
      ),
    );
    return interaction.showModal(modal);
  },
};
