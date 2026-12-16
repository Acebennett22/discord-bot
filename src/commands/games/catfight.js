const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed } = require('../../utils/embeds');
const { animateReply, progressBar, fetchGif } = require('../../utils/animate');
const { isOwner } = require('../../utils/ownerCheck');
const MOVES = ['throws a pillow at', 'bonks', 'tickle-attacks', 'steals the snacks of', 'dabs on', 'splashes water on', 'out-stares', 'roasts', 'yeets a plushie at', 'dance-battles'];
module.exports = {
  data: new SlashCommandBuilder().setName('catfight').setDescription('Deathbattle between two members.')
    .addUserOption((o) => o.setName('user').setDescription('First fighter').setRequired(true))
    .addUserOption((o) => o.setName('user2').setDescription('Second fighter (defaults to you)')),
  async execute(interaction) {
    const a = interaction.options.getUser('user');
    const b = interaction.options.getUser('user2') || interaction.user;
    let hpA = 100; let hpB = 100; const events = [];
    const aOwner = isOwner(a.id) && !isOwner(b.id);
    const bOwner = isOwner(b.id) && !isOwner(a.id);
    while (hpA > 0 && hpB > 0 && events.length < 12) {
      // Owner still takes hits, just fewer and weaker ones.
      const aHits = aOwner ? Math.random() < 0.7 : bOwner ? Math.random() < 0.3 : Math.random() < 0.5;
      const ownerHitting = (aHits && aOwner) || (!aHits && bOwner);
      const ownerHit = (aHits && bOwner) || (!aHits && aOwner);
      const dmg = ownerHitting ? 18 + Math.floor(Math.random() * 18)
        : ownerHit ? 5 + Math.floor(Math.random() * 11)
        : 8 + Math.floor(Math.random() * 25);
      if (aHits) { hpB = bOwner ? Math.max(10, hpB - dmg) : hpB - dmg; events.push({ line: `${a} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${b} for **${dmg}** damage!`, hpA, hpB }); }
      else { hpA = aOwner ? Math.max(10, hpA - dmg) : hpA - dmg; events.push({ line: `${b} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${a} for **${dmg}** damage!`, hpA, hpB }); }
    }
    // Guarantee the finish if the rounds ran out.
    if ((aOwner && hpB > 0) || (bOwner && hpA > 0)) {
      const dmg = aOwner ? hpB : hpA;
      if (aOwner) hpB = 0; else hpA = 0;
      const w = aOwner ? a : b; const l = aOwner ? b : a;
      events.push({ line: `${w} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${l} for **${dmg}** damage!`, hpA, hpB });
    }
    const winner = hpA > hpB ? a : b;
    const hpField = (e) => ({
      name: '❤️ HP',
      value: `${a} ${progressBar(Math.max(e.hpA, 0))} ${Math.max(e.hpA, 0)}\n${b} ${progressBar(Math.max(e.hpB, 0))} ${Math.max(e.hpB, 0)}`,
    });
    // Animated: reveal the fight in 3 chunks with HP bars, then the winner.
    const chunks = [events.slice(0, 4), events.slice(0, 8), events];
    const frames = chunks.map((chunk, i) => infoEmbed(
      `⚔️ Catfight deathbattle ${'💥'.repeat(i + 1)}`,
      chunk.map((e) => e.line).join('\n'),
      [hpField(chunk[chunk.length - 1])],
    ));
    const final = infoEmbed('⚔️ Catfight deathbattle', events.map((e) => e.line).join('\n'), [hpField(events[events.length - 1])])
      .addFields({ name: '🏆 Winner', value: `${winner} wins!` });
    const url = await fetchGif('punch');
    if (url) final.setImage(url);
    return animateReply(interaction, [...frames.slice(0, 2), final]);
  },
};
