// Original villainous-fun content for /evil (2.2.11).
const CURSES = [
  'May your socks always be slightly damp.',
  'May every charger you own only work at one specific angle.',
  'May you always step on the one squeaky floorboard at 3 AM.',
  'May your favourite song get stuck in your head during every exam.',
  'May the Wi-Fi drop exactly when the boss fight starts.',
  'May you forever have an itch you cannot reach.',
  'May every queue you join be the slowest one.',
  'May your pillow be warm on both sides.',
];
const HEXES = [
  'hexes {t} with eternal hiccups during serious conversations',
  'hexes {t} so every autocorrect betrays them at the worst moment',
  'hexes {t} with a permanent low-battery warning at 20%',
  'hexes {t} so the shopping cart wheel always pulls left',
  'hexes {t} with stepping in a puddle in fresh socks, weekly',
  'hexes {t} so every meeting could have been an email — and is a meeting anyway',
];
const SACRIFICES = [
  'sacrifices a rubber chicken to the void. The void is pleased.',
  'offers the last slice of pizza to the dark powers. A terrible price.',
  'sacrifices a perfectly good pen that actually worked. Monsters.',
  'burns a scented candle labelled "Villain Era" and nods solemnly.',
  'sacrifices their screen time. The darkness respects the commitment.',
  'offers up a single houseplant. It knew what it signed up for.',
];
const LAUGHS = [
  'MWAHAHAHA! ...Was that too much? No. MWAHAHAHA!',
  'Muahaha. The echo in this lair really sells it.',
  'NYEHEHEHE! A classic. The minions applaud politely.',
  'Bwahaha! Thunder, right on cue. Perfect.',
  'Heh. Heheh. HAHAHAHA! There it is.',
];
const PLOTS = [
  'Step 1: buy all the left shoes in town. Step 2: ??? Step 3: profit.',
  'Replace every "push" door sign with "pull". Chaos. Pure chaos.',
  'Train the pigeons. You know what for.',
  'Slowly move everyone\'s furniture two inches to the left. Every week.',
  'Corner the market on googly eyes. Then... stick them everywhere.',
  'Become the person who always replies-all. The ultimate power move.',
];
const MINION_TASKS = [
  'fetch the dramatic cape — the one with the high collar',
  'polish the evil laugh echo chamber',
  'feed the trapdoor alligators (they prefer chicken)',
  'label every potion bottle. Even the mystery one. Especially that one',
  'practice the menacing silhouette in the doorway',
  'update the "days since last hero foiled us" counter to zero',
];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
module.exports = { CURSES, HEXES, SACRIFICES, LAUGHS, PLOTS, MINION_TASKS, pick };
