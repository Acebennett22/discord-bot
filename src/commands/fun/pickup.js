const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { PICKUPS, pick } = require('../../utils/funContent');
module.exports = {
  data: new SlashCommandBuilder().setName('pickup').setDescription('Use a pickup line on a member.')
    .addUserOption((o) => o.setName('user').setDescription('Who to charm').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return interaction.reply({ embeds: [infoEmbed('💘 Pickup line', `${target}, ${pick(PICKUPS)}`).setColor(0xff69b4)] });
  },
};
