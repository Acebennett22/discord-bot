const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { BYES, pick } = require('../../utils/bitchyContent');
module.exports = {
  data: new SlashCommandBuilder().setName('bye').setDescription('Dismiss someone with style.')
    .addUserOption((o) => o.setName('user').setDescription('Who is dismissed').setRequired(false)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    const prefix = target ? `${target}. ` : '';
    return interaction.reply({ embeds: [infoEmbed('💅 Bye', `${prefix}${pick(BYES)}`).setColor(0xe91e63)] });
  },
};
