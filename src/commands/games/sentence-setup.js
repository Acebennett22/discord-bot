const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { animateMessage } = require('../../utils/animate');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('sentence-setup').setDescription('Start Make A Sentence in a channel.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((o) => o.setName('channel').setDescription('Game channel').addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addChannelOption((o) => o.setName('output').setDescription('Where finished sentences post (default: game channel)').addChannelTypes(ChannelType.GuildText)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ ephemeral, embeds: [errorEmbed('No database', 'Make A Sentence needs MySQL configured.')] });
    const channel = interaction.options.getChannel('channel');
    const output = interaction.options.getChannel('output');
    await db.query('UPDATE sentence_games SET active = 0 WHERE guild_id = ? AND channel_id = ?', [interaction.guildId, channel.id]);
    await db.query('INSERT INTO sentence_games (guild_id, channel_id, output_channel_id, words, active) VALUES (?, ?, ?, ?, 1)', [interaction.guildId, channel.id, output?.id || null, '[]']);
    const announcement = await channel.send({ embeds: [successEmbed('📝 Make A Sentence', '✏️ Sharpening pencils… ▰▰▱▱▱▱▱▱▱▱')] }).catch(() => null);
    await interaction.reply({ ephemeral, embeds: [successEmbed('Game started', `Make A Sentence is running in ${channel}.`)] });
    await animateMessage(announcement, [
      successEmbed('📝 Make A Sentence', 'Take turns posting **one word** each. End a word with `.` `?` or `!` to finish the sentence!'),
    ]);
    return undefined;
  },
};
