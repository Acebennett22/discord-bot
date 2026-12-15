const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { ROASTS, pick } = require('../../utils/funContent');
module.exports = {
  data: new SlashCommandBuilder().setName('roast').setDescription('Roast a member (all in good fun).')
    .addUserOption((o) => o.setName('user').setDescription('Who to roast').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return interaction.reply({ embeds: [infoEmbed('🔥 Roast', `${target}, ${pick(ROASTS)}`).setColor(0xff6b35)] });
  },
};
