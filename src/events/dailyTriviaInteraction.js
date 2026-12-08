// Daily trivia button answers — customId dtrivia:<guildId>:<date>:<optionIdx>
const { MessageFlags, Events } = require('discord.js');
const { infoEmbed, errorEmbed, successEmbed } = require('../utils/embeds');
const { answerDaily } = require('../utils/dailyTrivia');
const { ephemeralReplies } = require('../utils/ephemeral');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.isButton() || !interaction.customId.startsWith('dtrivia:')) return;
    const [, guildId, dateStr, idxStr] = interaction.customId.split(':');
    const result = await answerDaily(interaction, guildId, dateStr, Number(idxStr)).catch(() => null);
    if (!result) return interaction.reply({ephemeral, embeds: [errorEmbed('Trivia error', 'Something went wrong — try again.')] });
    if (result.status === 'correct') return interaction.reply({ embeds: [successEmbed('Correct!', result.message)], ephemeral });
    if (result.status === 'wrong') return interaction.reply({ embeds: [infoEmbed('🧠 Daily trivia', result.message)], ephemeral });
    return interaction.reply({ embeds: [infoEmbed('🧠 Daily trivia', result.message)], ephemeral });
  },
};
