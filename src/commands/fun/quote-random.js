const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('quote-random')
    .setDescription('Post a random saved quote from this server.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Database unavailable', 'Quotes need MySQL.')] });
    const rows = await db.query('SELECT * FROM quotes WHERE guild_id = ? ORDER BY RAND() LIMIT 1', [interaction.guildId]);
    if (!rows?.length) return interaction.reply({ephemeral, embeds: [errorEmbed('No quotes yet', 'No quotes saved in this server yet. Use /fun quote to save one.')] });
    const q = rows[0];
    const author = await interaction.client.users.fetch(q.author_id).catch(() => null);
    const embed = new EmbedBuilder()
      .setColor(0xf1c40f)
      .setAuthor({ name: author?.tag || 'Unknown user', iconURL: author?.displayAvatarURL?.() || null })
      .setDescription(`"${q.content}"`)
      .setFooter({ text: `Quote #${q.id} · ${new Date(q.created_at).toLocaleDateString()}` });
    return interaction.reply({ephemeral, embeds: [embed] });
  },
};
