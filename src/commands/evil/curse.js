const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { CURSES, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('curse').setDescription('Lay a petty curse on someone.')
    .addUserOption((o) => o.setName('user').setDescription('Who to curse').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return interaction.reply({ embeds: [infoEmbed('🔮 Curse', `${interaction.user} curses ${target}: *${pick(CURSES)}*`).setColor(0x6a1b9a)] });
  },
};
