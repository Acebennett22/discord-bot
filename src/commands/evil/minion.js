const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { revealReply } = require('../../utils/animate');
const { MINION_TASKS, pick } = require('../../utils/evilContent');
module.exports = {
  data: new SlashCommandBuilder().setName('minion').setDescription('Assign a minion task.')
    .addUserOption((o) => o.setName('user').setDescription('Your minion').setRequired(true)),
  async execute(interaction) {
    const target = interaction.options.getUser('user');
    return revealReply(interaction, { intro: { title: '👹 Summoning minion…', text: '▰▰▰▱▱▱▱▱▱▱' }, embed: infoEmbed('👹 Minion duty', `${target}, your master ${interaction.user} commands you to ${pick(MINION_TASKS)}.`).setColor(0x6a1b9a), gif: 'salute', color: 0x6a1b9a });
  },
};
