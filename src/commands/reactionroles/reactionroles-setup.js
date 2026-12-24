const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { buildRows, roleNameResolverFromGuild, getMappings } = require('../../utils/reactionRoles');
const { buildReactionRoleEmbed } = require('../../utils/rolePanelEmbed');
const { ephemeralReplies } = require('../../utils/ephemeral');
const { missingPanelPermissions, panelChannelError } = require('../../utils/panelChannel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('reactionroles-setup')
    .setDescription('Admin only: post a reaction-role message with emoji -> role pairs.')
    .addStringOption((o) => o.setName('title').setDescription('Message title').setRequired(true))
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post in (defaults to this one)'))
    .addStringOption((o) => o.setName('pairs').setDescription('Comma-separated emoji:role pairs, e.g. 🎮:Gamer, 📣:Announcements — use role NAMES'))
    .addStringOption((o) => o.setName('description').setDescription('Embed description (defaults to the toggle hint)').setMaxLength(1000))
    .addBooleanOption((o) => o.setName('exclusive').setDescription('Picking one role removes the others on this message (e.g. a color picker)'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    // 3.2.4: a read-only target channel blocks the bot too — say so
    // instead of letting channel.send() throw into the generic error.
    const missing = missingPanelPermissions(channel, interaction.guild?.members?.me);
    if (missing.length) return interaction.reply({ephemeral, embeds: [errorEmbed('Cannot post there', panelChannelError(channel, missing))] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Reaction roles need MySQL.')] });
    const title = interaction.options.getString('title');
    const pairsRaw = interaction.options.getString('pairs') || '';
    const exclusive = interaction.options.getBoolean('exclusive') || false;
    const description = interaction.options.getString('description') || undefined;
    let msg;
    try {
      msg = await channel.send({ embeds: [buildReactionRoleEmbed({ title, intro: description, mappings: [], exclusive }, panelOpts(interaction))] });
    } catch (err) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Cannot post there', `Discord refused the panel message in <#${channel.id}> (${err.message || 'unknown error'}). Check my View Channel, Send Messages, and Embed Links permissions in that channel, then try again.`)] });
    }
    const added = [];
    for (const pair of pairsRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [emoji, roleName] = pair.split(':').map((s) => s.trim());
      if (!emoji || !roleName) continue;
      const role = interaction.guild.roles.cache.find((r) => r.name.toLowerCase() === roleName.toLowerCase());
      if (!role) continue;
      await db.query(
        'INSERT INTO reaction_roles (guild_id, channel_id, message_id, emoji, role_id, exclusive) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE role_id = VALUES(role_id), exclusive = VALUES(exclusive)',
        [interaction.guildId, channel.id, msg.id, emoji, role.id, exclusive ? 1 : 0],
      );
      added.push(`${emoji} → ${role.name}`);
    }
    if (added.length) {
      try {
        const mappings = await getMappings(msg.id);
        await msg.edit({
          embeds: [buildReactionRoleEmbed({ title, intro: description, mappings, exclusive }, panelOpts(interaction))],
          components: await buildRows(msg.id, roleNameResolverFromGuild(interaction.guild)),
        });
      } catch (err) {
        return interaction.reply({ephemeral, embeds: [errorEmbed('Panel posted, buttons failed', `The panel is live in <#${channel.id}> (ID: ${msg.id}) and the mappings saved, but Discord refused the button update (${err.message || 'unknown error'}). Refresh the buttons from the dashboard Reaction Roles page.`)] });
      }
    }
    return interaction.reply({ephemeral, embeds: [successEmbed('Reaction roles posted', `Message is live in <#${channel.id}> (ID: ${msg.id}).${exclusive ? ' Exclusive: picking one removes the others on this message.' : ''}\n${added.length ? added.join('\n') : 'No pairs added yet — use /reactionroles add to add emoji → role pairs.'}`)] });
  },
};

function panelOpts(interaction) {
  return { fallbackIconUrl: interaction.guild?.members?.me?.displayAvatarURL?.() || undefined };
}
