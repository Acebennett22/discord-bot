// Handles bot feature suggestions (2.2.31): the /suggest feature modal
// submit and the 👍/👎 vote buttons on the posted embed. Dashboard
// submissions/votes live in src/dashboard.js (/suggest); both write the
// same feature_suggestions rows via src/utils/featureSuggestions.js.
const { Events } = require('discord.js');
const feature = require('../utils/featureSuggestions');
const { getGuildSettings } = require('../utils/guildSettings');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const db = require('../utils/database');
const { ephemeralReplies } = require('../utils/ephemeral');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    const isModal = interaction.isModalSubmit() && interaction.customId === 'feature_suggest_submit';
    const isVote = interaction.isButton()
      && (interaction.customId.startsWith('feature_up:') || interaction.customId.startsWith('feature_down:'));
    if (!isModal && !isVote) return;
    const ephemeral = await ephemeralReplies(interaction.guildId);

    // --- /suggest feature modal submit ---
    if (isModal) {
      const checked = feature.validateSuggestion({
        title: interaction.fields.getTextInputValue('title'),
        description: interaction.fields.getTextInputValue('details'),
        category: interaction.fields.getTextInputValue('category') || 'other',
      });
      if (!checked.ok) {
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Check your suggestion', checked.error)] });
      }
      if (!db.isEnabled()) {
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Database unavailable', 'Could not save your suggestion — try again in a few minutes.')] });
      }
      await interaction.deferReply({ ephemeral });
      const id = await feature.createFeatureSuggestion({
        submitterId: interaction.user.id,
        submitterName: interaction.user.username,
        ...checked.value,
        guildId: interaction.guildId,
        guildName: interaction.guild?.name || null,
      });
      if (!id) {
        return interaction.editReply({ embeds: [errorEmbed('Database unavailable', 'Could not save your suggestion — try again in a few minutes.')] });
      }
      const suggestion = await feature.getFeatureSuggestion(id);

      // Post to this server's suggestions channel when one is set.
      // Missing channel/permissions never lose the suggestion — it is
      // already saved and votable on the dashboard.
      let postedNote = 'It is live on the dashboard Suggest a feature page for voting.';
      const settings = await getGuildSettings(interaction.guildId).catch(() => null);
      const channelId = settings?.suggestionChannelId;
      if (channelId) {
        const channel = interaction.guild.channels.cache.get(channelId)
          || await interaction.guild.channels.fetch(channelId).catch(() => null);
        const sent = channel?.isTextBased()
          ? await channel.send({
            embeds: [feature.featureEmbed(suggestion)],
            components: feature.featureComponents(suggestion),
          }).catch((err) => {
            console.warn('[feature-suggestions] could not post to suggestions channel:', err.message);
            return null;
          })
          : null;
        if (sent) {
          await db.query(
            'UPDATE feature_suggestions SET channel_id = ?, message_id = ? WHERE id = ?',
            [channelId, sent.id, id],
          );
          postedNote = `It is live in <#${channelId}> and on the dashboard Suggest a feature page for voting.`;
        } else {
          postedNote = 'I could not post it in the suggestions channel (check my permissions there), but it is saved and votable on the dashboard.';
        }
      }
      return interaction.editReply({
        embeds: [successEmbed('Feature suggestion saved', `Thanks! **"${suggestion.title}"** (#${id}) was sent to the bot team. ${postedNote}`)],
      });
    }

    // --- Vote buttons (one vote per user, changeable, toggle to remove) ---
    const [action, idRaw] = interaction.customId.split(':');
    const id = parseInt(idRaw, 10);
    const result = await feature.castFeatureVote(id, interaction.user.id, action === 'feature_up' ? 'up' : 'down');
    if (!result.ok) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Vote failed', result.error)] });
    }
    await feature.syncFeatureEmbed(interaction.guild, result.suggestion);
    const verb = result.myVote ? `Vote recorded (${result.myVote === 'up' ? '👍' : '👎'})` : 'Vote removed';
    return interaction.reply({
      ephemeral,
      embeds: [successEmbed(verb, `Feature suggestion #${id} is now at 👍 ${result.up} · 👎 ${result.down}.`)],
    });
  },
};
