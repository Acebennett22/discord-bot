const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const MOVES = ['throws a pillow at', 'bonks', 'tickle-attacks', 'steals the snacks of', 'dabs on', 'splashes water on', 'out-stares', 'roasts', 'yeets a plushie at', 'dance-battles'];
module.exports = {
  data: new SlashCommandBuilder().setName('catfight').setDescription('Deathbattle between two members.')
    .addUserOption((o) => o.setName('user').setDescription('First fighter').setRequired(true))
    .addUserOption((o) => o.setName('user2').setDescription('Second fighter (defaults to you)')),
  async execute(interaction) {
    const a = interaction.options.getUser('user');
    const b = interaction.options.getUser('user2') || interaction.user;
    let hpA = 100; let hpB = 100; const lines = [];
    while (hpA > 0 && hpB > 0 && lines.length < 12) {
      const dmg = 8 + Math.floor(Math.random() * 25);
      if (Math.random() < 0.5) { hpB -= dmg; lines.push(`${a} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${b} for **${dmg}** damage! (${Math.max(hpB, 0)} HP left)`); }
      else { hpA -= dmg; lines.push(`${b} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${a} for **${dmg}** damage! (${Math.max(hpA, 0)} HP left)`); }
    }
    const winner = hpA > hpB ? a : b;
    return interaction.reply({ embeds: [infoEmbed('⚔️ Catfight deathbattle', lines.join('\n')).addFields({ name: '🏆 Winner', value: `${winner} wins!` })] });
  },
};
