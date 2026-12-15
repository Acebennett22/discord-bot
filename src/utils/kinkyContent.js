// Original playful-adult content for /kinky (2.2.10). NSFW-channel only,
// adults-only framing, per-user opt-out respected (see kinkyOptout.js).
// GIFs: nekos.best is SFW-only, so suggestive SFW categories are used and
// the text carries the spice; fetch failure falls back to text-only.
const ACTIONS = {
  spank: { emoji: '🍑', gif: 'bite', lines: [
    '{a} gives {t} a playful spank. Someone has been very naughty.',
    '{a} bends {t} over a knee for a well-earned spanking.',
    'SMACK. {a} reminds {t} who is in charge here.',
    '{a} lands a teasing spank on {t} and grins. "Count them."',
  ] },
  whip: { emoji: '⛓️', gif: 'kabedon', lines: [
    '{a} cracks a whip beside {t}. "On your knees."',
    '{a} trails the whip handle down {t}\'s jaw. "Behave."',
    'The whip snaps. {t} flinches — {a} smiles. "Good."',
    '{a} circles {t} slowly, whip in hand, saying nothing at all.',
  ] },
  tie: { emoji: '🪢', gif: 'handhold', lines: [
    '{a} ties {t}\'s wrists with silk rope. "Comfortable? Good. Stay."',
    '{a} binds {t} nice and snug, checking every knot twice.',
    'Rope, patience, and {t} completely at {a}\'s mercy.',
    '{a} ties {t} up and steps back to admire the work.',
  ] },
  tease: { emoji: '😏', gif: 'wink', lines: [
    '{a} leans in close to {t}... then pulls away. "Not yet."',
    '{a} whispers something filthy in {t}\'s ear and walks off.',
    '{a} traces a finger down {t}\'s chest and stops right where it gets interesting.',
    'All that tension and {a} just smirks at {t}. Cruel.',
  ] },
  striptease: { emoji: '💃', gif: 'dance', lines: [
    '{a} puts on a slow striptease for {t}. Eyes up here.',
    'Music low, lights lower — {a} dances for {t} and only {t}.',
    '{a} makes {t} watch every agonising second of the show.',
    'One piece at a time. {a} is in no hurry, and {t} is suffering beautifully.',
  ] },
  lapdance: { emoji: '🔥', gif: 'dance', lines: [
    '{a} gives {t} a lap dance. Hands where {a} can see them.',
    '{a} settles into {t}\'s lap and starts moving to the music.',
    'No touching. {a} makes sure {t} understands the rules.',
    '{a} grinds slow against {t} and whispers, "Still breathing?"',
  ] },
  deepkiss: { emoji: '💋', gif: 'kiss', lines: [
    '{a} grabs {t} by the collar and kisses them breathless.',
    '{a} pins {t} to the wall for a long, deep kiss.',
    'No small talk. {a} kisses {t} like they mean it.',
    '{a} tilts {t}\'s chin up and takes their time.',
  ] },
  bite: { emoji: '🧛', gif: 'bite', lines: [
    '{a} sinks teeth into {t}\'s neck, just hard enough to mark.',
    '{a} nibbles {t}\'s earlobe and breathes, "Mine."',
    'A bite, a gasp — {a} leaves {t} wanting more.',
    '{a} bites {t}\'s lower lip and pulls back slow.',
  ] },
};
const SELF_LINES = [
  'Treating yourself? Bold. The channel approves.',
  'Self-care comes in many forms. This is one of them.',
];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
module.exports = { ACTIONS, SELF_LINES, pick };
