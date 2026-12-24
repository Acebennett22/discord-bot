const { SlashCommandBuilder } = require('discord.js');
const { errorEmbed, infoEmbed } = require('../../utils/embeds');
const { askAI, isAiConfigured } = require('../../utils/ai');
const { ephemeralReplies } = require('../../utils/ephemeral');
const { getGuildSettings } = require('../../utils/guildSettings');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ask')
    .setDescription('Ask the AI a question.')
    .addStringOption((o) => o.setName('question').setDescription('Your question').setRequired(true).setMaxLength(1000)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!isAiConfigured()) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('AI not set up', 'The server owner needs to add an OpenAI API key in config.json (ai.apiKey). Any OpenAI-compatible endpoint works — see README.')] });
    }
    // Public hosting: AI runs on the operator's API key, so it is
    // opt-in per guild (same gate as the AI channel) — a stranger
    // guild cannot burn the key just by inviting the bot.
    const settings = interaction.guildId ? await getGuildSettings(interaction.guildId) : null;
    if (!settings?.aiEnabled) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('AI not enabled', 'AI chat is off in this server — an admin can enable it with /ai setup or on the dashboard.')] });
    }
    await interaction.deferReply({ ephemeral });
    const result = await askAI({
      guildId: interaction.guildId,
      guildName: interaction.guild?.name,
      userId: interaction.user.id,
      channelId: interaction.channelId,
      question: interaction.options.getString('question'),
    });
    if (!result.ok) return interaction.editReply({embeds: [errorEmbed('AI error', result.error)] });
    return interaction.editReply({embeds: [infoEmbed('💬 AI answer', result.reply)] });
  },
};
