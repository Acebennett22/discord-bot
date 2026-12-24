// Reaction-role button clicks toggle the role (one click = on, again = off).
// Exclusive mappings (2.2.27, e.g. a color picker) instead swap: picking a
// new one removes the member's other exclusive roles on that message.
// Requirements (required role / min days in server / min leveling level)
// are checked before granting — a member who misses one gets an ephemeral
// embed naming exactly what they missed. Removing a role never checks
// requirements.
const { Events } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const { getMappings, isMessageEnabled, exclusiveRemovals, buildRows, roleNameResolverFromGuild, panelEmbedFromExisting } = require('../utils/reactionRoles');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { getRank } = require('../utils/leveling');
const { ephemeralReplies } = require('../utils/ephemeral');

async function checkRequirements(interaction, mapping) {
  const missed = [];
  if (mapping.required_role_id && !interaction.member.roles.cache.has(mapping.required_role_id)) {
    missed.push(`You need the <@&${mapping.required_role_id}> role first.`);
  }
  if (mapping.min_days_in_server !== null && mapping.min_days_in_server !== undefined) {
    const joinedAt = interaction.member.joinedTimestamp;
    const days = joinedAt ? Math.floor((Date.now() - joinedAt) / 86_400_000) : 0;
    if (days < mapping.min_days_in_server) {
      missed.push(`You need to have been in the server for at least ${mapping.min_days_in_server} days (you're at ${days}).`);
    }
  }
  if (mapping.min_level !== null && mapping.min_level !== undefined) {
    const rank = await getRank(interaction.user.id, interaction.guildId).catch(() => null);
    const level = rank?.level ?? 0;
    if (level < mapping.min_level) {
      missed.push(`You need leveling level ${mapping.min_level} or higher (you're level ${level}).`);
    }
  }
  return missed;
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.isButton() || !interaction.customId.startsWith('rr:')) return;
    const roleId = interaction.customId.split(':')[1];
    // Paused reaction-role message (1.14.1): buttons are disabled when off,
    // but a stale click can still arrive — refuse it instead of granting.
    if (!(await isMessageEnabled(interaction.message.id))) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Paused', 'Reaction roles are paused on this message right now.')] });
    }
    const mappings = await getMappings(interaction.message.id);
    selfHealPanel(interaction, mappings);
    const mapping = mappings.find((m) => m.role_id === roleId);
    if (!mapping) return interaction.reply({ephemeral, embeds: [errorEmbed('Unavailable', 'That role is no longer available on this message.')] });
    const role = interaction.guild.roles.cache.get(roleId);
    if (!role) return interaction.reply({ephemeral, embeds: [errorEmbed('Role gone', 'That role no longer exists.')] });
    if (interaction.member.roles.cache.has(roleId)) {
      await interaction.member.roles.remove(role).catch(() => {});
      return interaction.reply({ embeds: [successEmbed('Role removed', `➖ Removed the **${role.name}** role.`)], ephemeral });
    }
    const missed = await checkRequirements(interaction, mapping);
    if (missed.length) {
      return interaction.reply({
        embeds: [errorEmbed('You don\'t meet the requirements', `You can't take the **${role.name}** role yet:\n${missed.map((m) => `• ${m}`).join('\n')}`)],
        ephemeral,
      });
    }
    // Exclusive pick (2.2.27): granting this role removes the member's
    // other exclusive roles on this message first (one color at a time).
    // Clicking the current one already toggled off above. Requirements
    // were checked before any removal, so a refused pick changes nothing.
    const removals = exclusiveRemovals(mappings, roleId, interaction.member.roles.cache.keys());
    const replaced = removals.map((id) => interaction.guild.roles.cache.get(id)?.name).filter(Boolean);
    if (removals.length) await interaction.member.roles.remove(removals).catch(() => {});
    await interaction.member.roles.add(role).catch(() => {});
    const note = replaced.length ? ` (replaced **${replaced.join('**, **')}**)` : '';
    return interaction.reply({ embeds: [successEmbed('Role added', `➕ You now have the **${role.name}** role!${note}`)], ephemeral });
  },
};

// Panels posted before 3.2.5 have no embed fields — restyle them in
// place on first click after deploy. Fire-and-forget.
function selfHealPanel(interaction, mappings) {
  const embed = interaction.message?.embeds?.[0];
  if (!embed || embed.fields?.length) return;
  (async () => {
    await interaction.message.edit({
      embeds: [panelEmbedFromExisting(embed, mappings, null, {
        fallbackIconUrl: interaction.guild?.members?.me?.displayAvatarURL?.() || undefined,
      })],
      components: await buildRows(interaction.message.id, roleNameResolverFromGuild(interaction.guild)),
    });
  })().catch(() => {});
}
