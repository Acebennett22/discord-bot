const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { CLAPBACKS, pick } = require('../../utils/bitchyContent');
module.exports = {
  data: new SlashCommandBuilder().setName('clapback').setDescription('Fire a clapback.')
    .addUserOption((o) => o.setName('user').setDescription('Who to clap back at').setRequired(false)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    const prefix = target ? `${target} — ` : '';
    return interaction.reply({ embeds: [infoEmbed('👏 Clapback', `${prefix}${pick(CLAPBACKS)}`).setColor(0xe91e63)] });
  },
};
