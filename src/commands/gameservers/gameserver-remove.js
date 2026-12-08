const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('gameserver-remove')
    .setDescription('Admin only: stop tracking a game server.')
    .addStringOption((o) => o.setName('name').setDescription('Display name of the server to remove').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Tracked game servers are stored in MySQL.')] });
    const res = await db.query('DELETE FROM game_servers WHERE guild_id = ? AND name = ?', [interaction.guildId, interaction.options.getString('name')]);
    if (!res || res.affectedRows === 0) return interaction.reply({ephemeral, embeds: [errorEmbed('Not found', 'No DB-tracked server with that name in this server. (Config-level entries in config.json are edited there.)')] });
    return interaction.reply({ephemeral,  embeds: [successEmbed('Game server removed', `Stopped tracking **${interaction.options.getString('name')}**.`)] });
  },
};
