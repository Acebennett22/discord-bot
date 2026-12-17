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
    await interaction.deferReply().catch(() => {});
    const a = interaction.options.getUser('user');
    const b = interaction.options.getUser('user2') || interaction.user;
    let hpA = 100; let hpB = 100; const events = [];
    const aOwner = isOwner(a.id) && !isOwner(b.id);
    const bOwner = isOwner(b.id) && !isOwner(a.id);
    if (aOwner || bOwner) {
      // Owner always wins, but takes real damage getting there: final HP is a
      // random 15-45, and every damage number matches the HP actually lost
      // (no hits bouncing off a floor).
      const owner = aOwner ? a : b;
      const foe = aOwner ? b : a;
      const ownerFinalHp = 15 + Math.floor(Math.random() * 31);
      const splitDamage = (total, min, max) => {
        const hits = [];
        let left = total;
        while (left > 0) {
          let dmg = left <= max ? left : min + Math.floor(Math.random() * (max - min + 1));
          if (left - dmg > 0 && left - dmg < min) dmg = left - min;
          hits.push(dmg);
          left -= dmg;
        }
        return hits;
      };
      const ownerHits = splitDamage(100, 18, 35);
      const foeHits = splitDamage(100 - ownerFinalHp, 8, 20);
      // Interleave the hits, with the owner's killing blow last.
      const plan = [
        ...ownerHits.slice(0, -1).map((dmg) => ({ byOwner: true, dmg })),
        ...foeHits.map((dmg) => ({ byOwner: false, dmg })),
      ].sort(() => Math.random() - 0.5);
      plan.push({ byOwner: true, dmg: ownerHits[ownerHits.length - 1] });
      for (const hit of plan) {
        if (hit.byOwner) {
          if (aOwner) hpB -= hit.dmg; else hpA -= hit.dmg;
          events.push({ line: `${owner} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${foe} for **${hit.dmg}** damage!`, hpA, hpB });
        } else {
          if (aOwner) hpA -= hit.dmg; else hpB -= hit.dmg;
          events.push({ line: `${foe} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${owner} for **${hit.dmg}** damage!`, hpA, hpB });
        }
      }
    } else if (Math.random() < 0.1) {
      // Draw: both get worn down, then a simultaneous double KO.
      while (hpA > 25 && hpB > 25 && events.length < 10) {
        const dmg = 8 + Math.floor(Math.random() * 18);
        if (Math.random() < 0.5) { hpB = Math.max(25, hpB - dmg); events.push({ line: `${a} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${b} for **${dmg}** damage!`, hpA, hpB }); }
        else { hpA = Math.max(25, hpA - dmg); events.push({ line: `${b} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${a} for **${dmg}** damage!`, hpA, hpB }); }
      }
      hpA = 0; hpB = 0;
      events.push({ line: `${a} and ${b} land the final blow on each other at the exact same moment — double KO!`, hpA, hpB });
    } else {
      while (hpA > 0 && hpB > 0 && events.length < 12) {
        const dmg = 8 + Math.floor(Math.random() * 25);
        if (Math.random() < 0.5) { hpB -= dmg; events.push({ line: `${a} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${b} for **${dmg}** damage!`, hpA, hpB }); }
        else { hpA -= dmg; events.push({ line: `${b} ${MOVES[Math.floor(Math.random() * MOVES.length)]} ${a} for **${dmg}** damage!`, hpA, hpB }); }
      }
    }
    const draw = hpA <= 0 && hpB <= 0;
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
      .addFields(draw ? { name: '🤝 Draw', value: `${a} and ${b} draw!` } : { name: '🏆 Winner', value: `${winner} wins!` });
    const url = await fetchGif('punch');
    if (url) final.setImage(url);
    return animateReply(interaction, [...frames.slice(0, 2), final], { content: `${a} ${b}`, allowedMentions: { users: [a.id, b.id] } });
  },
};
