const { SlashCommandBuilder } = require('discord.js');
const { errorEmbed } = require('../../utils/embeds');
const { getRules, formatRulesEmbed } = require('../../utils/serverRules');
const { ephemeralReplies } = require('../../utils/ephemeral');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rules')
    .setDescription('Show the server rules.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const rules = await getRules(interaction.guildId);
    if (!rules) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('No rules set', 'This server has no rules set up yet — an admin can run /tools rules-setup to add them.')] });
    }
    return interaction.reply({ephemeral, embeds: [formatRulesEmbed(rules.title, rules.content)] });
  },
};
