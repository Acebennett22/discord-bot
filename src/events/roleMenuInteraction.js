// Role menu select — customId rolemenu:<menuId>. Selecting an option
// toggles that role; requirements (1.2.6) are checked before granting.
const { Events } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { getMenu, getMenuItems, checkItemRequirements, buildMenuComponents } = require('../utils/roleMenus');
const { buildRoleMenuEmbed } = require('../utils/rolePanelEmbed');
const { ephemeralReplies } = require('../utils/ephemeral');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.isStringSelectMenu() || !interaction.customId.startsWith('rolemenu:')) return;
    const menuId = Number(interaction.customId.split(':')[1]);
    const roleId = interaction.values?.[0];
    if (!roleId) return;
    const items = await getMenuItems(menuId);
    selfHealPanel(interaction, menuId, items);
    const item = items.find((i) => i.role_id === roleId);
    if (!item) return interaction.reply({ephemeral, embeds: [errorEmbed('Unavailable', 'That role is no longer on this menu.')] });
    const role = interaction.guild.roles.cache.get(roleId);
    if (!role) return interaction.reply({ephemeral, embeds: [errorEmbed('Role gone', 'That role no longer exists.')] });
    if (interaction.member.roles.cache.has(roleId)) {
      await interaction.member.roles.remove(role).catch(() => {});
      return interaction.reply({ embeds: [successEmbed('Role removed', `➖ Removed the **${role.name}** role.`)], ephemeral });
    }
    const missed = await checkItemRequirements(interaction.member, item);
    if (missed.length) {
      return interaction.reply({
        embeds: [errorEmbed('You don\'t meet the requirements', `You can't take the **${role.name}** role yet:\n${missed.map((m) => `• ${m}`).join('\n')}`)],
        ephemeral,
      });
    }
    await interaction.member.roles.add(role).catch(() => {});
    return interaction.reply({ embeds: [successEmbed('Role added', `➕ You now have the **${role.name}** role!`)], ephemeral });
  },
};

// Panels posted before 3.2.5 have no embed fields (and may still read
// "No roles yet") — restyle them in place on first use after deploy,
// no recreate needed. Fire-and-forget: never delays the toggle reply.
function selfHealPanel(interaction, menuId, items) {
  const embed = interaction.message?.embeds?.[0];
  if (!embed || embed.fields?.length) return;
  (async () => {
    const menu = await getMenu(interaction.guildId, menuId);
    if (!menu) return;
    const enriched = items.map((i) => ({ ...i, role_name: interaction.guild.roles.cache.get(i.role_id)?.name || null }));
    await interaction.message.edit({
      embeds: [buildRoleMenuEmbed(menu, enriched, {
        fallbackIconUrl: interaction.guild?.members?.me?.displayAvatarURL?.() || undefined,
      })],
      components: enriched.length ? buildMenuComponents(menuId, enriched) : [],
    });
  })().catch(() => {});
}
