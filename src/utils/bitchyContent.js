// Original sassy content for /bitchy (2.2.12). Shade the behaviour, never
// protected classes; no slurs.
const SHADE = [
  'Interesting outfit. Brave. Very brave.',
  'Oh, you\'re still talking? I zoned out two sentences ago, sweetie.',
  'That take was so cold, it needs a jacket.',
  'You have main-character energy in a background-extra storyline.',
  'Bless your heart for trying. Truly. Bless it.',
  'Your confidence is doing a lot of heavy lifting for your talent.',
  'I\'d explain it slower, but I don\'t have that kind of time.',
  'Cute. Wrong, but cute.',
];
const READS = [
  'You type like every message is a group project nobody asked for.',
  'Your vibe is "forgotten password" — locked out and slightly panicked.',
  'You bring the energy of a loading screen to every conversation.',
  'Your playlist, your posts, your takes — a trilogy of "oh no".',
  'You are the human equivalent of a reply-all accident.',
  'Every story you tell has a sequel nobody greenlit.',
];
const CLAPBACKS = [
  'And yet, here you are, still thinking about me. Rent-free, darling.',
  'I\'d agree with you, but then we\'d both be wrong and I have standards.',
  'Sorry, I don\'t take criticism from someone with that profile picture.',
  'You\'re entitled to your opinion. It\'s wrong, but you\'re entitled.',
  'That was almost clever. Keep practising, you\'ll get there.',
  'I\'m not arguing, I\'m just explaining why I\'m right. There\'s a difference.',
];
const SIDEEYES = [
  'gives {t} the side-eye of the century. 👀',
  'looks at {t}, looks away, looks back slower. 👀',
  'raises one eyebrow at {t}. That\'s the whole review.',
  'stares at {t} over imaginary sunglasses. 👀',
];
const BYES = [
  'Anyway. Bye. 💅',
  'This conversation has expired. Bye now.',
  'I\'d stay and chat, but I just remembered I don\'t want to. Bye.',
  'Talk to the hand, the face is booked and busy. Bye.',
  'Exit stage left, pursued by better plans. Bye.',
];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
module.exports = { SHADE, READS, CLAPBACKS, SIDEEYES, BYES, pick };
