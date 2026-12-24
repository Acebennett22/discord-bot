const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../../utils/embeds');
const { addWarn, getWarns } = require('../../utils/warns');
const { getGuildSettings } = require('../../utils/guildSettings');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Warn a member, or list their warnings.')
    .addSubcommand((s) => s.setName('add').setDescription('Add a warning to a member.')
      .addUserOption((o) => o.setName('user').setDescription('Member to warn').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Reason for the warning').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('List a member\'s warnings.')
      .addUserOption((o) => o.setName('user').setDescription('Member to check').setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const sub = interaction.options.getSubcommand();
    const user = interaction.options.getUser('user');
    if (sub === 'add') {
      const reason = interaction.options.getString('reason');
      // Self / bot / owner / hierarchy checks (M-26, H-11): /warn add had
      // none, so a mod could warn the server owner or themselves and
      // inflate counts toward the threshold. Same checks as /tempban.
      if (user.id === interaction.user.id) {
        return interaction.reply({ephemeral, embeds: [errorEmbed('Warn failed', 'You cannot warn yourself.')] });
      }
      if (interaction.client?.user && user.id === interaction.client.user.id) {
        return interaction.reply({ephemeral, embeds: [errorEmbed('Warn failed', 'You cannot warn me.')] });
      }
      if (user.id === interaction.guild.ownerId) {
        return interaction.reply({ephemeral, embeds: [errorEmbed('Warn failed', 'You cannot warn the server owner.')] });
      }
      const target = interaction.guild.members.cache.get(user.id)
        || await interaction.guild.members.fetch(user.id).catch(() => null);
      if (target && interaction.user.id !== interaction.guild.ownerId
        && target.roles.highest.position >= interaction.member.roles.highest.position) {
        return interaction.reply({ephemeral, embeds: [errorEmbed('Warn failed', 'That member has a higher or equal top role than you.')] });
      }
      const warns = addWarn(interaction.guildId, user.id, { reason, moderator: interaction.user.tag, moderatorId: interaction.user.id });
      // Auto-action: if the guild set a warn threshold (dashboard / /setup),
      // apply it once the count is reached.
      let actionNote = '';
      const settings = await getGuildSettings(interaction.guildId);
      // M-26: fire exactly when the threshold is reached, not on every
      // warn past it — `>=` re-applied the timeout/kick/ban on the 4th,
      // 5th, ... warn.
      if (settings.warnThreshold && warns.length === settings.warnThreshold && settings.warnAction) {
        const member = target
          || interaction.guild.members.cache.get(user.id)
          || await interaction.guild.members.fetch(user.id).catch(() => null);
        // H-11: the auto-action is the invoker's action too — never apply
        // it to someone above the invoker (the checks above already refuse
        // the warn itself in that case, so this is a belt-and-braces guard
        // for a threshold lowered after the warn was added).
        const hierarchyOk = !member || interaction.user.id === interaction.guild.ownerId
          || member.roles.highest.position < interaction.member.roles.highest.position;
        if (!hierarchyOk) {
          actionNote = `\n⚠️ Warn threshold reached (${warns.length}/${settings.warnThreshold}), but the auto-action was skipped — that member has a higher or equal top role than you.`;
        } else {
        try {
          if (settings.warnAction === 'timeout' && member?.moderatable) {
            await member.timeout(10 * 60_000, `Reached ${warns.length} warnings`);
            actionNote = `\n⚠️ Warn threshold reached (${warns.length}/${settings.warnThreshold}) — member timed out for 10 minutes.`;
          } else if (settings.warnAction === 'kick' && member?.kickable) {
            await member.kick(`Reached ${warns.length} warnings`);
            actionNote = `\n⚠️ Warn threshold reached (${warns.length}/${settings.warnThreshold}) — member kicked.`;
          } else if (settings.warnAction === 'ban' && member?.bannable) {
            await interaction.guild.members.ban(user.id, { reason: `Reached ${warns.length} warnings` });
            actionNote = `\n⚠️ Warn threshold reached (${warns.length}/${settings.warnThreshold}) — member banned.`;
          }
        } catch (err) { actionNote = `\n⚠️ Warn threshold reached, but the auto-action failed: ${err.message}`; }
        }
      }
      return interaction.reply({ephemeral,  embeds: [successEmbed('Member warned', `**${user.tag}** was warned.\nReason: ${reason}\nThey now have **${warns.length}** warning(s).${actionNote}`)] });
    }
    const warns = getWarns(interaction.guildId, user.id);
    if (!warns.length) return interaction.reply({ephemeral,  embeds: [infoEmbed('Warnings', `**${user.tag}** has no warnings.`)] });
    const lines = warns.map((w, i) => `**${i + 1}.** ${w.reason} — by ${w.moderator} (${new Date(w.date).toLocaleString()})`);
    return interaction.reply({ephemeral,  embeds: [infoEmbed(`Warnings for ${user.tag} (${warns.length})`, lines.join('\n'))] });
  },
};
