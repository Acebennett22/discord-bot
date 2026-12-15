// Free no-key APIs for PixxieBot-inspired facts commands (2.2.9).
async function getJson(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}
const FACTS = [
  'Honey never spoils — archaeologists found edible honey in ancient Egyptian tombs.',
  'Octopuses have three hearts and blue blood.',
  'Bananas are berries, but strawberries are not.',
  'The Eiffel Tower grows about 15 cm taller in summer heat.',
  'Sea otters hold hands while sleeping so they do not drift apart.',
  'There are more possible chess games than atoms in the observable universe.',
  'Wombat poop is cube-shaped.',
  'The first oranges were green, not orange.',
  'A day on Venus is longer than a year on Venus.',
  'Hot water can freeze faster than cold water — the Mpemba effect.',
  'Sharks existed before trees.',
  'The unicorn is Scotland\'s national animal.',
  'Mantis shrimp can punch with the force of a bullet.',
  'Your nose can remember 50,000 different scents.',
  'Cows have best friends and get stressed when separated.',
  'The inventor of the Pringles can is buried in one.',
  'A group of flamingos is called a flamboyance.',
  'Nintendo was founded in 1889, selling playing cards.',
  'The heart of a blue whale is the size of a small car.',
  'There is enough DNA in your body to stretch to the sun and back 60 times.',
];
const DRAG_QUEENS = [
  ['RuPaul', 'Host and creator of RuPaul\'s Drag Race.'],
  ['Bianca Del Rio', 'Winner of Drag Race season 6, comedy legend.'],
  ['Alaska', 'Winner of All Stars 2.'],
  ['Bob the Drag Queen', 'Winner of season 8.'],
  ['Jinkx Monsoon', 'Winner of season 5 and All Stars 7.'],
  ['Trixie Mattel', 'Winner of All Stars 3.'],
  ['Katya', 'Fan favorite from season 7 and All Stars 2.'],
  ['Sasha Velour', 'Winner of season 9, famous rose-petal reveal.'],
  ['Aquaria', 'Winner of season 10.'],
  ['Yvie Oddly', 'Winner of season 11.'],
  ['Jaida Essence Hall', 'Winner of season 12.'],
  ['Symone', 'Winner of season 13.'],
  ['Willow Pill', 'Winner of season 14.'],
  ['Sasha Colby', 'Winner of season 15.'],
  ['Nymphia Wind', 'Winner of season 16.'],
  ['Raja', 'Winner of season 3.'],
  ['Violet Chachki', 'Winner of season 7.'],
  ['Trinity The Tuck', 'Winner of All Stars 4 (tie).'],
  ['Monet X Change', 'Winner of All Stars 4 (tie) and All Stars 7 runner-up.'],
  ['Shea Couleé', 'Winner of All Stars 5.'],
];
module.exports = { getJson, FACTS, DRAG_QUEENS };
