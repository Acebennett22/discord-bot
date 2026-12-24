const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { buildRows, roleNameResolverFromGuild, getMappings, panelEmbedFromExisting } = require('../../utils/reactionRoles');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('reactionroles-add')
    .setDescription('Admin only: add an emoji -> role pair to a reaction-role message.')
    .addStringOption((o) => o.setName('message_id').setDescription('Message ID of the reaction-role message').setRequired(true))
    .addStringOption((o) => o.setName('emoji').setDescription('Emoji (unicode or custom)').setRequired(true))
    .addRoleOption((o) => o.setName('role').setDescription('Role to grant').setRequired(true))
    .addRoleOption((o) => o.setName('required_role').setDescription('Optional: member must already have this role'))
    .addIntegerOption((o) => o.setName('min_days').setDescription('Optional: member must have been in the server at least this many days').setMinValue(0).setMaxValue(3650))
    .addIntegerOption((o) => o.setName('min_level').setDescription('Optional: member must be at least this leveling level').setMinValue(0).setMaxValue(100))
    .addBooleanOption((o) => o.setName('exclusive').setDescription('Picking this role removes other exclusive roles on the message (e.g. colors)'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Reaction roles need MySQL.')] });
    const messageId = interaction.options.getString('message_id');
    const emoji = interaction.options.getString('emoji');
    const role = interaction.options.getRole('role');
    const requiredRole = interaction.options.getRole('required_role');
    const minDays = interaction.options.getInteger('min_days');
    const minLevel = interaction.options.getInteger('min_level');
    const exclusive = interaction.options.getBoolean('exclusive') || false;
    const rows = await db.query('SELECT channel_id FROM reaction_roles WHERE message_id = ? LIMIT 1', [messageId]);
    const channelId = rows?.[0]?.channel_id || interaction.channelId;
    // queryDetailed (not query): a failed INSERT must be told to the admin
    // instead of replying "Pair added" for a pair that never saved. The
    // wrapper returns { rows, error } — rows is the OkPacket (affectedRows
    // 1 = inserted, 2 = updated, 0 = already exactly this pair), so any of
    // those means the pair is stored; only a real error is a failure.
    const { error } = await db.queryDetailed(
      'INSERT INTO reaction_roles (guild_id, channel_id, message_id, emoji, role_id, required_role_id, min_days_in_server, min_level, exclusive) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE role_id = VALUES(role_id), required_role_id = VALUES(required_role_id), min_days_in_server = VALUES(min_days_in_server), min_level = VALUES(min_level), exclusive = VALUES(exclusive)',
      [interaction.guildId, channelId, messageId, emoji, role.id, requiredRole?.id || null, minDays ?? null, minLevel ?? null, exclusive ? 1 : 0],
    );
    if (error) return interaction.reply({ephemeral, embeds: [errorEmbed('Could not save pair', `The database refused the reaction-role pair: ${error.sqlMessage || error.message}`)] });
    const channel = interaction.guild.channels.cache.get(channelId) || await interaction.guild.channels.fetch(channelId).catch(() => null);
    const msg = channel ? await channel.messages.fetch(messageId).catch(() => null) : null;
    if (msg) {
      const mappings = await getMappings(messageId);
      await msg.edit({
        embeds: [panelEmbedFromExisting(msg.embeds?.[0], mappings, null, panelOpts(interaction))],
        components: await buildRows(messageId, roleNameResolverFromGuild(interaction.guild)),
      }).catch(() => {});
    }
    const reqs = [
      requiredRole ? `requires <@&${requiredRole.id}>` : null,
      minDays !== null && minDays !== undefined ? `requires ${minDays}+ days in server` : null,
      minLevel !== null && minLevel !== undefined ? `requires level ${minLevel}+` : null,
      exclusive ? 'exclusive (replaces other exclusive picks on this message)' : null,
    ].filter(Boolean).join(', ');
    return interaction.reply({ephemeral, embeds: [successEmbed('Pair added', `${emoji} → **${role.name}** on message ${messageId}.${reqs ? `\nRequirements: ${reqs}.` : ''}`)] });
  },
};

function panelOpts(interaction) {
  return { fallbackIconUrl: interaction.guild?.members?.me?.displayAvatarURL?.() || undefined };
}
