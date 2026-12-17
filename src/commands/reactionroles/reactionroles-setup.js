const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { buildRows, roleNameResolverFromGuild } = require('../../utils/reactionRoles');
const { ephemeralReplies } = require('../../utils/ephemeral');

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
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Reaction roles need MySQL.')] });
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const title = interaction.options.getString('title');
    const pairsRaw = interaction.options.getString('pairs') || '';
    const exclusive = interaction.options.getBoolean('exclusive') || false;
    const description = interaction.options.getString('description')
      || (exclusive
        ? 'Pick one below — picking another switches it, and clicking your current pick again clears it.'
        : 'Click a button below to toggle a role.');
    const msg = await channel.send({ embeds: [infoEmbed(title, description)] });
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
      await msg.edit({ embeds: [infoEmbed(title, `${description}\n\n${added.join('\n')}`)], components: await buildRows(msg.id, roleNameResolverFromGuild(interaction.guild)) });
    }
    return interaction.reply({ephemeral, embeds: [successEmbed('Reaction roles posted', `Message is live in <#${channel.id}> (ID: ${msg.id}).${exclusive ? ' Exclusive: picking one removes the others on this message.' : ''}\n${added.length ? added.join('\n') : 'No pairs added yet — use /reactionroles-add to add emoji → role pairs.'}`)] });
  },
};
