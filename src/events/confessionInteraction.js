// Confession modal submit + approve/deny buttons (1.6.4).
// The author is only visible to staff in the review queue — never in the
// posted confession, and never in the approval buttons' public surface.
const { Events } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const db = require('../utils/database');
const { submitConfession, postConfession } = require('../utils/confessions');
const { successEmbed, errorEmbed, infoEmbed } = require('../utils/embeds');
const { ephemeralReplies } = require('../utils/ephemeral');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
    // Modal submit.
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (interaction.isModalSubmit() && interaction.customId === 'confess_submit') {
      const content = interaction.fields.getTextInputValue('confession_text');
      const result = await submitConfession(interaction.client, interaction.guildId, interaction.user.id, content).catch(() => null);
      if (!result?.ok) {
        return interaction.reply({ embeds: [errorEmbed('Confession failed', result?.error || 'Something went wrong.')], ephemeral });
      }
      return interaction.reply({
        embeds: [successEmbed('Confession submitted', result.posted
          ? `🤫 Your confession was posted anonymously as #${result.confession.id}.`
          : `🤫 Your confession was submitted for staff review (ID #${result.confession.id}). It will be posted anonymously if approved.`)],
        ephemeral,
      });
    }
    // Approve / deny buttons (staff only).
    if (interaction.isButton() && (interaction.customId.startsWith('confess_approve:') || interaction.customId.startsWith('confess_deny:'))) {
      const [kind, idStr] = interaction.customId.split(':');
      const action = kind === 'confess_approve' ? 'approve' : 'deny';
      const id = parseInt(idStr, 10);
      if (!interaction.memberPermissions?.has('ManageMessages') && !interaction.memberPermissions?.has('Administrator')) {
        return interaction.reply({ embeds: [errorEmbed('Staff only', 'Only staff can review confessions.')], ephemeral });
      }
      const rows = await db.query('SELECT * FROM confessions WHERE id = ? AND guild_id = ?', [id, interaction.guildId]);
      const confession = rows?.[0];
      if (!confession) return interaction.reply({ embeds: [errorEmbed('Not found', 'That confession no longer exists.')], ephemeral });
      if (confession.status !== 'pending') return interaction.reply({ embeds: [infoEmbed('Already reviewed', `Confession #${id} is already ${confession.status}.`)], ephemeral });
      if (action === 'deny') {
        // Claim first: only the reviewer whose UPDATE flips pending ->
        // denied proceeds — a racing deny/approve gets 0 rows.
        const denied = await db.queryDetailed("UPDATE confessions SET status = 'denied', reviewed_by = ? WHERE id = ? AND status = 'pending'", [interaction.user.id, id]);
        if (!denied || denied.error || denied.rows?.affectedRows !== 1) {
          return interaction.reply({ embeds: [infoEmbed('Already reviewed', `Confession #${id} has already been reviewed.`)], ephemeral });
        }
        return interaction.update({ embeds: [infoEmbed('Confession denied', `Confession #${id} was denied by ${interaction.user.tag}. The author is not notified.`)], components: [] });
      }
      // Approve: claim first, same as deny.
      const approved = await db.queryDetailed("UPDATE confessions SET status = 'approved', reviewed_by = ? WHERE id = ? AND status = 'pending'", [interaction.user.id, id]);
      if (!approved || approved.error || approved.rows?.affectedRows !== 1) {
        return interaction.reply({ embeds: [infoEmbed('Already reviewed', `Confession #${id} has already been reviewed.`)], ephemeral });
      }
      // A throwing post (e.g. the channel send failing) is a post
      // failure too — treat it like { ok: false } so the rollback below
      // runs and the confession is not stuck approved-but-unposted.
      let posted;
      try {
        posted = await postConfession(interaction.client, interaction.guildId, confession);
      } catch (e) {
        posted = { ok: false, error: e.message || 'Could not post the confession.' };
      }
      if (!posted.ok) {
        // Roll the claim back to 'pending' so the confession is not
        // stuck approved-but-unposted — another staff member can retry.
        await db.query("UPDATE confessions SET status = 'pending', reviewed_by = NULL WHERE id = ? AND status = 'approved'", [id]);
        return interaction.reply({ embeds: [errorEmbed('Could not post', `${posted.error} The confession is back in the review queue — try approving it again.`)] , ephemeral });
      }
      return interaction.update({ embeds: [successEmbed('Confession approved', `Confession #${id} was posted anonymously.`)], components: [] });
    }
  },
};
