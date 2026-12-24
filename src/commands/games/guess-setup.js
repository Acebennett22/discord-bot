const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { animateMessage } = require('../../utils/animate');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('guess-setup').setDescription('Start Guess The Number in a channel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((o) => o.setName('channel').setDescription('Game channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addIntegerOption((o) => o.setName('min').setDescription('Minimum (default 1)'))
    .addIntegerOption((o) => o.setName('max').setDescription('Maximum (default 100)')),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ ephemeral, embeds: [errorEmbed('No database', 'Guess The Number needs MySQL configured.')] });
    const channel = interaction.options.getChannel('channel');
    let min = interaction.options.getInteger('min') ?? 1;
    let max = interaction.options.getInteger('max') ?? 100;
    if (max <= min) [min, max] = [1, 100];
    const secret = min + Math.floor(Math.random() * (max - min + 1));
    await db.query('UPDATE guess_games SET active = 0 WHERE guild_id = ? AND channel_id = ?', [interaction.guildId, channel.id]);
    await db.query('INSERT INTO guess_games (guild_id, channel_id, secret, min_value, max_value, active) VALUES (?, ?, ?, ?, ?, 1)', [interaction.guildId, channel.id, secret, min, max]);
    const announcement = await channel.send({ embeds: [successEmbed('🔢 Guess The Number', '🎲 Picking a number… ▰▰▱▱▱▱▱▱▱▱')] }).catch(() => null);
    await interaction.reply({ ephemeral, embeds: [successEmbed('Game started', `Guess The Number is running in ${channel}.`)] });
    await animateMessage(announcement, [
      successEmbed('🔢 Guess The Number', '🎲 Picking a number… ▰▰▰▰▰▱▱▱▱▱'),
      successEmbed('🔢 Guess The Number', `I picked a number between **${min}** and **${max}**. Type your guess! ⬆️ means higher, ⬇️ means lower.`),
    ]);
    return undefined;
  },
};
