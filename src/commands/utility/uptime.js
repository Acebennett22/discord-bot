const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { ephemeralReplies } = require('../../utils/ephemeral');
const { formatUptime } = require('../../utils/time');

module.exports = {
  data: new SlashCommandBuilder().setName('uptime').setDescription('Show how long the bot has been online.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    return interaction.reply({ephemeral,  embeds: [infoEmbed('Uptime', `I've been online for **${formatUptime(interaction.client.uptime, { style: 'seconds' })}**.`)] });
  },
};
