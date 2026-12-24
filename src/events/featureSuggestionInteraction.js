// Handles bot feature suggestions (2.2.31): the /suggest feature modal
// submit and the 👍/👎 vote buttons on the posted embeds. Dashboard
// submissions/votes live in src/dashboard.js (/suggest); both write the
// same feature_suggestions rows via src/utils/featureSuggestions.js.
//
// 3.1.0 fan-out: a submission posts its voting embed to EVERY server
// with a suggestions channel configured (not just this one), and every
// vote syncs the counts on all copies. Per-server failures never fail
// the submission or the vote.
const { Events } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const feature = require('../utils/featureSuggestions');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const db = require('../utils/database');
const { ephemeralReplies } = require('../utils/ephemeral');

const voteThrottle = new Map(); // userId -> last vote ms (edit-amplification guard)

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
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
      // Spam limit (public hosting): submissions fan out to every
      // configured server, so cap at 5/hour per user — same as the
      // dashboard limiter.
      const recent = await db.query(
        'SELECT COUNT(*) AS n FROM feature_suggestions WHERE submitter_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)',
        [interaction.user.id],
      ).catch(() => null);
      if (recent?.[0]?.n >= 5) {
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Slow down', 'You can submit up to 5 feature suggestions per hour — try again later.')] });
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

      // Fan out to every configured server. Missing channel/permissions
      // in some servers never lose the suggestion — it is already saved
      // and votable on the dashboard and wherever the post landed.
      const fan = await feature.postFeatureSuggestionToAll(interaction.client, suggestion)
        .catch((err) => {
          console.warn('[feature-suggestions] fan-out failed:', err.message);
          return { posted: [], failed: [] };
        });
      if (fan.failed.length) {
        console.warn(`[feature-suggestions] suggestion #${id} could not post to ${fan.failed.length} server(s):`,
          fan.failed.map((f) => `${f.guildId} (${f.error})`).join('; '));
      }
      const postedNote = fan.posted.length
        ? `It was posted for voting in ${fan.posted.length} server${fan.posted.length === 1 ? '' : 's'} with a suggestions channel, and on the dashboard Suggest a feature page.`
        : 'It is live on the dashboard Suggest a feature page for voting. (No server has a suggestions channel configured yet — admins can set one with /suggest setup.)';
      return interaction.editReply({
        embeds: [successEmbed('Feature suggestion saved', `Thanks! **"${suggestion.title}"** (#${id}) was sent to the bot team. ${postedNote}`)],
      });
    }

    // --- Vote buttons (one vote per user, changeable, toggle to remove) ---
    if (interaction.isButton()) {
      const lastVote = voteThrottle.get(interaction.user.id) || 0;
      if (Date.now() - lastVote < 2000) return;
      voteThrottle.set(interaction.user.id, Date.now());
    }
    const [action, idRaw] = interaction.customId.split(':');
    const id = parseInt(idRaw, 10);
    const result = await feature.castFeatureVote(id, interaction.user.id, action === 'feature_up' ? 'up' : 'down');
    if (!result.ok) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Vote failed', result.error)] });
    }
    // Sync every posted copy (and backfill any configured server that
    // has no copy yet, for suggestions predating fan-out).
    await feature.syncFeatureEmbeds(interaction.client, result.suggestion);
    const verb = result.myVote ? `Vote recorded (${result.myVote === 'up' ? '👍' : '👎'})` : 'Vote removed';
    return interaction.reply({
      ephemeral,
      embeds: [successEmbed(verb, `Feature suggestion #${id} is now at 👍 ${result.up} · 👎 ${result.down}.`)],
    });
  },
};
