// PixxieBot-inspired games (2.2.7): Hangry Games stats, Guess The Number,
// Make A Sentence. All state per-guild in MySQL; graceful no-DB fallback.
const db = require('./database');
const { infoEmbed, successEmbed } = require('./embeds');
const { animateMessage, progressBar } = require('./animate');

const ELIMINATIONS = [
  '{killer} bonked {victim} with a stale baguette.',
  '{victim} tripped over a banana peel placed by {killer}.',
  '{killer} challenged {victim} to a staring contest. {victim} blinked first — forever.',
  '{victim} ate the mystery meat {killer} left behind.',
  '{killer} outran {victim} and took the last burger.',
  '{victim} was eliminated by {killer} in a dance-off.',
  '{killer} hid {victim}\'s shoes. {victim} never recovered.',
  '{victim} lost a thumb war to {killer}.',
  '{killer} told a joke so bad {victim} forfeited.',
  '{victim} slipped on {killer}\'s spilled soda.',
  '{killer} won the rock-paper-scissors championship against {victim}.',
  '{victim} was caught napping by {killer}.',
];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function simulateHangry(names, protectedName) {
  const alive = shuffle([...names]);
  const rounds = [];
  let round = 1;
  const draw = !protectedName && Math.random() < 0.1;
  while (alive.length > (draw ? 2 : 1)) {
    const lines = [];
    const deaths = Math.max(1, Math.floor(alive.length / 3));
    for (let i = 0; i < deaths && alive.length > 1; i++) {
      const pool = alive.filter((n) => n !== protectedName);
      const victim = pool[Math.floor(Math.random() * pool.length)];
      alive.splice(alive.indexOf(victim), 1);
      const killer = pick(alive);
      lines.push(pick(ELIMINATIONS).replaceAll('{killer}', `**${killer}**`).replaceAll('{victim}', victim));
    }
    rounds.push({ round: round++, lines, remaining: alive.length });
  }
  if (draw) {
    rounds.push({ round, lines: [`**${alive[0]}** and **${alive[1]}** take each other out at the exact same moment!`], remaining: 0 });
    return { winner: null, draw: [...alive], rounds };
  }
  return { winner: alive[0], rounds };
}

async function recordHangryWin(guildId, userId) {
  if (!db.isEnabled()) return;
  await db.query('INSERT INTO hangry_stats (guild_id, user_id, wins, games) VALUES (?, ?, 1, 1) ON DUPLICATE KEY UPDATE wins = wins + 1, games = games + 1', [guildId, userId]).catch(() => {});
}
async function recordHangryGame(guildId, userIds) {
  if (!db.isEnabled()) return;
  for (const id of userIds) {
    await db.query('INSERT INTO hangry_stats (guild_id, user_id, wins, games) VALUES (?, ?, 0, 1) ON DUPLICATE KEY UPDATE games = games + 1', [guildId, id]).catch(() => {});
  }
}

// Guess The Number + Make A Sentence message handling.
async function handleGameMessage(message) {
  if (message.author.bot || !message.guild || !db.isEnabled()) return;
  const guessRows = await db.query('SELECT * FROM guess_games WHERE guild_id = ? AND channel_id = ? AND active = 1', [message.guildId, message.channelId]).catch(() => null);
  const game = guessRows?.[0];
  if (game && /^-?\d+$/.test(message.content.trim())) {
    const guess = parseInt(message.content.trim(), 10);
    if (guess === game.secret) {
      await db.query('UPDATE guess_games SET active = 0 WHERE id = ?', [game.id]).catch(() => {});
      await db.query('INSERT INTO guess_stats (guild_id, user_id, wins) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE wins = wins + 1', [message.guildId, message.author.id]).catch(() => {});
      const next = game.min_value + Math.floor(Math.random() * (game.max_value - game.min_value + 1));
      await db.query('INSERT INTO guess_games (guild_id, channel_id, secret, min_value, max_value, active) VALUES (?, ?, ?, ?, ?, 1)', [message.guildId, message.channelId, next, game.min_value, game.max_value]).catch(() => {});
      const celebration = await message.reply({ embeds: [successEmbed('🎉 Correct!', `🎊 ${message.author} guessed **${guess}**!`)] }).catch(() => null);
      await animateMessage(celebration, [
        successEmbed('🎉 Correct!', `✨🎊✨ ${message.author} guessed **${guess}**! ✨🎊✨`),
        successEmbed('🎉 Correct!', `${message.author} guessed **${guess}**! A new number between **${game.min_value}** and **${game.max_value}** has been picked.`),
      ]);
    } else {
      await message.react(guess < game.secret ? '⬆️' : '⬇️').catch(() => {});
      // Animated warmth hint for close guesses (auto-deletes; far guesses
      // keep the quiet reaction-only hint so the channel does not flood).
      const range = Math.max(1, game.max_value - game.min_value);
      const distance = Math.abs(game.secret - guess);
      if (distance <= Math.max(2, Math.round(range * 0.1))) {
        const warmth = Math.round((1 - distance / range) * 100);
        const arrow = guess < game.secret ? '⬆️ higher' : '⬇️ lower';
        const hint = await message.reply({ embeds: [infoEmbed('🔥 Getting warmer…', `${arrow} — warmth ${progressBar(warmth)} ${warmth}%`)] }).catch(() => null);
        await animateMessage(hint, [
          infoEmbed('🔥🔥 Getting warmer…', `${arrow} — warmth ${progressBar(warmth)} ${warmth}%`),
        ]);
        setTimeout(() => hint?.delete().catch(() => {}), 6000);
      }
    }
    return;
  }
  const sentRows = await db.query('SELECT * FROM sentence_games WHERE guild_id = ? AND channel_id = ? AND active = 1', [message.guildId, message.channelId]).catch(() => null);
  const sent = sentRows?.[0];
  if (!sent) return;
  const word = message.content.trim();
  if (!word || /\s/.test(word) || word.length > 40) return;
  if (sent.last_user_id === message.author.id) {
    await message.react('⏳').catch(() => {});
    return;
  }
  let words = [];
  try { words = JSON.parse(sent.words || '[]'); } catch { words = []; }
  words.push(word);
  const done = /[.!?]$/.test(word);
  if (done) {
    const sentence = words.join(' ');
    await db.query('UPDATE sentence_games SET words = ?, last_user_id = NULL WHERE id = ?', ['[]', sent.id]).catch(() => {});
    const target = sent.output_channel_id
      ? await message.guild.channels.fetch(sent.output_channel_id).catch(() => null)
      : message.channel;
    if (target?.isTextBased?.()) {
      await target.send({ embeds: [infoEmbed('📝 Sentence complete!', sentence)] }).catch(() => {});
    }
  } else {
    await db.query('UPDATE sentence_games SET words = ?, last_user_id = ? WHERE id = ?', [JSON.stringify(words), message.author.id, sent.id]).catch(() => {});
    await message.react('✅').catch(() => {});
  }
}

module.exports = { simulateHangry, recordHangryWin, recordHangryGame, handleGameMessage };
