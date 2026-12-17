// Norse lore content (2.2.24): gods, realms, creatures, Elder Futhark
// runes, Hávamál verses (Bellows translation, public domain), quiz bank.
const GODS = [
  { name: 'Odin', title: 'All-Father, god of wisdom, war and the dead', desc: 'Gave an eye at Mímir\'s well for wisdom and hung nine nights on Yggdrasil to win the runes. Ravens Huginn and Muninn bring him news of the world; he rules Valhalla and chooses half the slain.' },
  { name: 'Thor', title: 'God of thunder', desc: 'Wields Mjölnir, wears the belt Megingjörð that doubles his strength, and rides a chariot pulled by goats Tanngrisnir and Tanngnjóstr. Defender of Asgard and Midgard against the jötnar.' },
  { name: 'Freyja', title: 'Goddess of love, beauty and seiðr', desc: 'Of the Vanir, she rides a chariot drawn by cats, wears the necklace Brísingamen, and takes half the battlefield dead to Fólkvangr. Taught seiðr magic to the Æsir.' },
  { name: 'Freyr', title: 'God of harvest, peace and prosperity', desc: 'Vanir god who gave his sword to win Gerðr, rides the golden boar Gullinbursti, and owns the ship Skíðblaðnir that folds into a pouch. At Ragnarök he falls to Surtr, swordless.' },
  { name: 'Loki', title: 'Trickster and shapeshifter', desc: 'Blood-brother of Odin, father of Fenrir, Jörmungandr and Hel. His mischief both saves and dooms the gods; bound beneath a serpent for Baldr\'s death until Ragnarök.' },
  { name: 'Baldr', title: 'God of light and purity', desc: 'Odin and Frigg\'s beloved son, killed by a mistletoe dart thrown by blind Höðr at Loki\'s urging. His death is the first sign of Ragnarök; he returns after it.' },
  { name: 'Frigg', title: 'Queen of Asgard, goddess of foresight', desc: 'Odin\'s wife, who knows all fates but tells none. She tried to make everything in the world swear not to harm Baldr — everything except mistletoe.' },
  { name: 'Týr', title: 'God of war and law', desc: 'Placed his hand in Fenrir\'s mouth as pledge when the gods bound the wolf with Gleipnir, and lost it. The bravest of the Æsir; the rune Tiwaz bears his name.' },
  { name: 'Heimdall', title: 'Watchman of the gods', desc: 'Guards Bifröst, needs less sleep than a bird, and can hear grass growing. He will blow Gjallarhorn at Ragnarök and kill — and be killed by — Loki.' },
  { name: 'Hel', title: 'Ruler of the dead', desc: 'Loki\'s daughter, half living flesh and half corpse, set by Odin over Helheim where those who die of sickness and old age go. Even Odin must bargain with her.' },
  { name: 'Njörðr', title: 'God of sea and wind', desc: 'Vanir hostage to the Æsir, father of Freyr and Freyja, dwells at Nóatún. Sailors and fishermen call on him for calm seas and full nets.' },
  { name: 'Skaði', title: 'Goddess of winter and the hunt', desc: 'Jötunn who came to Asgard demanding vengeance for her father Þjazi and chose Njörðr as husband by his feet. She skis and hunts in the mountains of Þrymheimr.' },
  { name: 'Bragi', title: 'God of poetry', desc: 'The skalds\' god, husband of Iðunn, with runes carved on his tongue. In Valhalla he welcomes fallen heroes with verse.' },
  { name: 'Iðunn', title: 'Keeper of the apples of youth', desc: 'Her apples keep the gods young. When Þjazi abducted her, the Æsir began to age until Loki rescued her in falcon shape.' },
  { name: 'Víðarr', title: 'The silent god of vengeance', desc: 'Odin\'s son who will avenge him at Ragnarök, tearing Fenrir\'s jaws apart with a shoe made of all the leather scraps men have ever cut away.' },
  { name: 'Vali', title: 'God of vengeance', desc: 'Born to Odin and Rindr for one purpose: to avenge Baldr. One night old, he slew Höðr without washing his hands or combing his hair.' },
  { name: 'Höðr', title: 'The blind god', desc: 'Odin\'s blind son, tricked by Loki into throwing the mistletoe that killed Baldr. Slain by Vali, he returns with Baldr after Ragnarök.' },
  { name: 'Mímir', title: 'Keeper of the well of wisdom', desc: 'Guardian of Mímisbrunnr beneath Yggdrasil. Beheaded in the Æsir-Vanir war, his head was preserved by Odin and still whispers counsel.' },
  { name: 'Eir', title: 'Goddess of healing', desc: 'The best of physicians, attendant of Frigg on Lyfjaberg, the hill of healing. Valkyries and healers invoke her name.' },
  { name: 'Forseti', title: 'God of justice', desc: 'Baldr and Nanna\'s son, whose hall Glitnir settles every dispute. All who come to him with lawsuits go away reconciled.' },
];
const REALMS = [
  { name: 'Asgard', desc: 'Home of the Æsir, walled by a giant\'s labor and reached by the rainbow bridge Bifröst. Valhalla, Odin\'s hall of the slain, stands here.' },
  { name: 'Midgard', desc: 'The world of men, fenced by the gods from Ymir\'s eyebrows to keep out the jötnar. Jörmungandr circles it in the sea.' },
  { name: 'Vanaheim', desc: 'Home of the Vanir — Njörðr, Freyr and Freyja — gods of fertility, sea and seiðr, exchanged as hostages after the first war.' },
  { name: 'Jötunheim', desc: 'Land of the jötnar (giants), wild mountains and forests east of Midgard. Thor journeys here often; Útgarða-Loki rules its great castle.' },
  { name: 'Alfheim', desc: 'Home of the light elves, given to Freyr as a tooth-gift. Brighter than the sun, its people are fairer than any others.' },
  { name: 'Svartalfheim', desc: 'Underground home of the dwarves (dark elves), master smiths who forged Mjölnir, Gungnir, Draupnir and Gleipnir.' },
  { name: 'Niflheim', desc: 'The primordial world of ice and mist, with the spring Hvergelmir from which eleven rivers flow. Helheim lies within its cold.' },
  { name: 'Muspelheim', desc: 'The primordial world of fire, guarded by Surtr with his flaming sword. At Ragnarök its sons ride out and burn the world.' },
  { name: 'Helheim', desc: 'Realm of the dead who die of age and sickness, ruled by Hel. Its gates are guarded by the hound Garmr; the bridge Gjallarbrú leads there.' },
];
const CREATURES = [
  { name: 'Fenrir', desc: 'The monstrous wolf, son of Loki, bound by the ribbon Gleipnir after biting off Týr\'s hand. At Ragnarök he breaks free and swallows Odin.' },
  { name: 'Jörmungandr', desc: 'The world serpent, Loki\'s child cast into the sea, grown so large it encircles Midgard biting its own tail. Thor fishes for it and will kill it at Ragnarök, dying from its venom.' },
  { name: 'Huginn and Muninn', desc: 'Odin\'s ravens — Thought and Memory — who fly over the world each day and whisper all they see into his ears at breakfast.' },
  { name: 'Sleipnir', desc: 'Odin\'s eight-legged horse, fastest of all, born of Loki in mare shape and the stallion Svaðilfari. Carries Odin between worlds, even to Hel.' },
  { name: 'Ratatoskr', desc: 'The squirrel who runs up and down Yggdrasil carrying insults between the eagle at the top and Níðhöggr at the roots.' },
  { name: 'Níðhöggr', desc: 'The dragon gnawing Yggdrasil\'s roots in Niflheim, feeding on the corpses of oath-breakers and murderers.' },
  { name: 'Geri and Freki', desc: 'Odin\'s wolves, "the greedy" and "the ravenous", who sit at his table in Valhalla and eat his share of the meat.' },
  { name: 'Gullinbursti', desc: 'Freyr\'s golden-bristled boar, forged by dwarves, whose mane lights up night and day as he runs over sea and sky.' },
  { name: 'Tanngrisnir and Tanngnjóstr', desc: 'Thor\'s goats, who pull his chariot. He can eat them at night and resurrect them next morning with Mjölnir — if the bones are unbroken.' },
  { name: 'Garmr', desc: 'The blood-stained hound chained before Gnipahellir, guarding Hel\'s gate. At Ragnarök he breaks loose and kills — and is killed by — Týr.' },
  { name: 'Fáfnir', desc: 'The dwarf who became a dragon guarding the cursed gold of Andvari. Sigurd slew him by digging a pit and stabbing upward, then understood bird-speech from his heart\'s blood.' },
  { name: 'Hraesvelgr', desc: 'The corpse-swallower, a giant in eagle shape at the edge of heaven; the beating of his wings is the wind.' },
];
const RUNES = [
  ['ᚠ', 'Fehu', 'Wealth, cattle, abundance — earned prosperity and the energy to create it.'],
  ['ᚢ', 'Uruz', 'The aurochs — raw strength, health, endurance and untamed potential.'],
  ['ᚦ', 'Thurisaz', 'The thorn / Thor — protection, defense, and the sharp force that clears obstacles.'],
  ['ᚨ', 'Ansuz', 'Odin\'s rune — breath, speech, wisdom, inspiration and communication.'],
  ['ᚱ', 'Raidho', 'The ride — journey, rhythm, right action and movement toward a goal.'],
  ['ᚲ', 'Kenaz', 'The torch — knowledge, craft, creativity and inner fire.'],
  ['ᚷ', 'Gebo', 'The gift — exchange, generosity, partnership and balance in giving.'],
  ['ᚹ', 'Wunjo', 'Joy — harmony, fellowship, contentment and things going well.'],
  ['ᚺ', 'Hagalaz', 'Hail — disruption, forces beyond control, and the seed within destruction.'],
  ['ᚾ', 'Nauthiz', 'Need — constraint, necessity, patience and the fire kindled by hardship.'],
  ['ᛁ', 'Isa', 'Ice — stillness, focus, waiting; a pause that preserves.'],
  ['ᛃ', 'Jera', 'The harvest year — cycles, patience rewarded, what you sow returns.'],
  ['ᛇ', 'Eihwaz', 'The yew — endurance, the axis between worlds, life through death.'],
  ['ᛈ', 'Perthro', 'The dice cup — fate, chance, hidden things and mystery.'],
  ['ᛉ', 'Algiz', 'Elk-sedge — protection, higher self, the hand raised to the gods.'],
  ['ᛋ', 'Sowilo', 'The sun — victory, vitality, clarity and guidance.'],
  ['ᛏ', 'Tiwaz', 'Týr\'s rune — honor, sacrifice, justice and righteous victory.'],
  ['ᛒ', 'Berkano', 'The birch — birth, growth, renewal and nurturing beginnings.'],
  ['ᛖ', 'Ehwaz', 'The horse — trust, partnership, movement and loyalty.'],
  ['ᛗ', 'Mannaz', 'Man — humanity, community, self-knowledge and mutual aid.'],
  ['ᛚ', 'Laguz', 'Water — intuition, flow, dreams and the unconscious deep.'],
  ['ᛜ', 'Ingwaz', 'Ing / Freyr — stored energy, fertility, completion before a new cycle.'],
  ['ᛞ', 'Dagaz', 'Day — dawn, breakthrough, awakening and transformation.'],
  ['ᛟ', 'Othala', 'Ancestral land — heritage, home, inheritance and belonging.'],
].map(([glyph, name, meaning]) => ({ glyph, name, meaning }));
const HAVAMAL = [
  [1, 'Within the gates, ere a man shall go, full warily let him watch; for long shall he look about him, little guessing where a foe may lurk.'],
  [6, 'A man shall not boast of his keenness of mind, but keep it close in his breast; to the silent and wise does ill come seldom when he goes as guest to a house.'],
  [8, 'Happy is he who wins for himself fair fame and kindly words; but hard is it to have when a man would have the good will of another.'],
  [10, 'A better burden can no man bear on the way than his mother wit; no worse provision can he take from table than too much beer.'],
  [16, 'The coward believes he will live forever if he holds back in the battle, but in old age he shall have no peace though spears have spared his limbs.'],
  [20, 'A greedy man, if he be not mindful, eats to his life\'s hurt; oft the belly of the fool will bring him to scorn when he comes among the wise.'],
  [26, 'A witless man, when he meets with men, had best in silence abide; for no one shall find that he nothing knows, if his mouth is not opened too much.'],
  [36, 'A small hut of one\'s own is better, a man is master at home; his heart bleeds in the beggar who needs must ask at each meal.'],
  [38, 'Far from his weapons in the open field a man should fare not a foot; for never he knows when the need for a spear shall arise on the distant road.'],
  [42, 'To his friend a man should be a friend and gifts with gifts requite; laughter for laughter let men exchange, but leasing for lying.'],
  [50, 'The pine tree wastes which is perched on the hill, nor bark nor needles shelter it; such is the man whom none doth love; for what should he longer live?'],
  [57, 'Brand burns from brand until burned it is, fire is kindled from fire; man from man becomes known in speech, but a fool from his lack of it.'],
  [62, 'When the eagle comes to the ocean old, he snaps and hangs his head; so is a man who comes among many and has but few to speak for him.'],
  [71, 'Better a living man than a dead one; a man alive can take a cow. Fire I saw burning for the rich man dead, and before his door he lay.'],
  [76, 'Cattle die, and kinsmen die, and so one dies one\'s self; but a noble name will never die, if good renown one gets.'],
  [77, 'Cattle die, and kinsmen die, and so one dies one\'s self; one thing I know that never dies, the fame of a dead man\'s deeds.'],
  [89, 'Trust not a maiden\'s words, nor the words a woman speaks; for their hearts were shaped on a whirling wheel, and falsehood fixed in their breasts.'],
  [111, 'It is time to speak from the sage\'s seat; hard by the well of Urd I was silent, I saw and pondered, I listened to the speech of men.'],
  [127, 'Where evil you know, as evil proclaim it, and make no friendship with foes.'],
  [144, 'Know how to cut them, know how to read them, know how to stain them, know how to prove them, know how to ask, know how to offer, know how to send, know how to slay.'],
].map(([verse, text]) => ({ verse, text }));
const QUIZ = [
  { q: 'What did Odin sacrifice at Mímir\'s well?', a: ['His eye', 'His hand', 'His spear', 'His raven'], correct: 0 },
  { q: 'Who bit off Týr\'s hand?', a: ['Fenrir', 'Garmr', 'Jörmungandr', 'Fáfnir'], correct: 0 },
  { q: 'What is Thor\'s hammer called?', a: ['Gungnir', 'Mjölnir', 'Draupnir', 'Gleipnir'], correct: 1 },
  { q: 'How many legs does Sleipnir have?', a: ['Four', 'Six', 'Eight', 'Twelve'], correct: 2 },
  { q: 'What killed Baldr?', a: ['A sword', 'Mistletoe', 'Poison', 'A wolf'], correct: 1 },
  { q: 'Who guards Bifröst?', a: ['Heimdall', 'Víðarr', 'Bragi', 'Forseti'], correct: 0 },
  { q: 'What are Odin\'s ravens named?', a: ['Geri and Freki', 'Huginn and Muninn', 'Tanngrisnir and Tanngnjóstr', 'Sköll and Hati'], correct: 1 },
  { q: 'Which realm is home of the dwarves?', a: ['Alfheim', 'Vanaheim', 'Svartalfheim', 'Niflheim'], correct: 2 },
  { q: 'What will Surtr do at Ragnarök?', a: ['Flood the world', 'Burn the world', 'Swallow the sun', 'Break Bifröst'], correct: 1 },
  { q: 'What keeps the gods young?', a: ['Mead of poetry', 'Iðunn\'s apples', 'Mímir\'s well', 'Draupnir\'s rings'], correct: 1 },
  { q: 'Who is Fenrir\'s father?', a: ['Odin', 'Thor', 'Loki', 'Týr'], correct: 2 },
  { q: 'What ribbon bound Fenrir?', a: ['Gleipnir', 'Brísingamen', 'Megingjörð', 'Andvaranaut'], correct: 0 },
];
const LORE = [...GODS.map((g) => ({ ...g, kind: 'God' })), ...REALMS.map((r) => ({ ...r, kind: 'Realm' })), ...CREATURES.map((c) => ({ ...c, kind: 'Creature' }))];
module.exports = { GODS, REALMS, CREATURES, RUNES, HAVAMAL, QUIZ, LORE };

const BLOTS = [
  { name: 'Dísablót / Disting', month: 2, day: 1, desc: 'Honoring the dísir — female ancestral spirits — and asking Freyja for a good year.' },
  { name: 'Ostara / Spring Equinox', month: 3, day: 20, desc: 'Eostre and the returning light; eggs, seeds and new beginnings.' },
  { name: 'Valborg / May Eve', month: 4, day: 30, desc: 'Bonfires to drive off winter spirits and welcome spring in earnest.' },
  { name: 'Midsummer / Litha', month: 6, day: 21, desc: 'The longest day — Sunna at her peak, bonfires, herbs and feasting.' },
  { name: 'Freyfaxi / First Harvest', month: 8, day: 1, desc: 'Thanking Freyr for the first grain; bread baked from the new harvest.' },
  { name: 'Winter Nights / Vetrnætr', month: 10, day: 14, desc: 'Start of winter, honoring Freyr, the álfar and the ancestors as the veil thins.' },
  { name: 'Álfablót', month: 11, day: 1, desc: 'Private family offering to the elves and ancestors; no outsiders admitted in the old accounts.' },
  { name: 'Yule / Jól', month: 12, day: 21, desc: 'Midwinter, the Wild Hunt rides, Odin leads the dead; oaths sworn on the boar and the sun reborn.' },
  { name: 'Thorri / Midwinter Blót', month: 1, day: 15, desc: 'Icelandic midwinter feast honoring Thorri and Thor, asking for winter\'s end.' },
];
const SAGAS = [
  { name: 'Völsunga saga', desc: 'Sigurd the dragon-slayer, Brynhildr, the cursed gold of Andvari and the fall of the Völsung line. The Norse root of Tolkien\'s Ring.' },
  { name: 'Egil\'s saga', desc: 'Egil Skallagrímsson — ugly, brilliant skald and berserker who versed his way out of King Eirik Bloodaxe\'s death sentence.' },
  { name: 'Njál\'s saga', desc: 'Iceland\'s greatest saga: friendship, law and feud ending in the burning of Njáll and his family in their own house.' },
  { name: 'Laxdæla saga', desc: 'Generations of the Laxárdalr families; Guðrún Ósvífrsdóttir, love, jealousy and the killing of Kjartan.' },
  { name: 'Grettir\'s saga', desc: 'Grettir the Strong, outlaw for twenty years, who wrestled the draugr Glámr and was cursed to fear the dark.' },
  { name: 'Hervarar saga', desc: 'The cursed sword Tyrfing, shieldmaiden Hervör waking her dead father in his mound to claim it, and the battle of the Goths and Huns.' },
  { name: 'Ragnars saga', desc: 'Ragnar Lothbrok, his sons the Boneless and Snake-in-the-Eye, and his death in King Ælla\'s snake pit: "How the little pigs would grunt if they knew how the old boar suffers."' },
  { name: 'Heimskringla', desc: 'Snorri Sturluson\'s history of Norway\'s kings, opening with the Ynglinga saga where Odin arrives as a mortal king from the east.' },
];
const KENNINGS = [
  ['whale-road', 'the sea'], ['battle-sweat', 'blood'], ['spear-storm', 'battle'], ['wave-steed', 'a ship'],
  ['sky-candle', 'the sun'], ['night-moon of the forehead', 'an eye'], ['raven-feeder', 'a warrior'],
  ['gold-breaker', 'a generous lord'], ['sea-fire', 'gold'], ['wound-sea', 'blood'], ['shield-storm', 'battle'],
  ['thought-ravens\' master', 'Odin'], ['serpent of the wound', 'a sword'], ['flame of the hall', 'a sword'],
  ['steed of the waves', 'a ship'], ['earth-belt', 'the world serpent'], ['cup of the giant', 'the sea'],
  ['fire of the sea-king', 'gold'], ['storm of shields', 'battle'], ['dew of the sword', 'blood'],
];
const NAME_PARTS = {
  first: [['Björn', 'bear'], ['Sig', 'victory'], ['Ragn', 'counsel of the gods'], ['Thor', 'Thor'], ['Frey', 'Freyr'], ['As', 'god'], ['Hall', 'rock/hall'], ['Stein', 'stone'], ['Eirik', 'ever-ruler'], ['Harald', 'army-ruler'], ['Leif', 'heir'], ['Ing', 'Ing/Freyr'], ['Ulf', 'wolf'], ['Hrafn', 'raven'], ['Brand', 'sword/fire'], ['Geir', 'spear']],
  second: [['hildr', 'battle'], ['ridr', 'rider'], ['gerdr', 'enclosure'], ['laug', 'oath/wedding'], ['fridr', 'peace/beautiful'], ['dis', 'goddess/spirit'], ['veig', 'strength'], ['borg', 'fortress'], ['rún', 'rune/secret'], ['ve', 'shrine'], ['gardr', 'yard/realm'], ['mundr', 'protection'], ['leifr', 'heir'], ['valdr', 'ruler'], ['steinn', 'stone'], ['björn', 'bear']],
};
const GOD_QUIZ = [
  { q: 'In a fight, you would rather…', opts: [['Lead from the front', 'Thor'], ['Outsmart everyone', 'Odin'], ['Protect your people', 'Týr'], ['Vanish and strike later', 'Loki']] },
  { q: 'Pick a treasure:', opts: [['A weapon no one else can lift', 'Thor'], ['Knowledge nobody else has', 'Odin'], ['Gold that brings love and luck', 'Freyja'], ['A ship that folds into a pouch', 'Freyr']] },
  { q: 'Your ideal hall:', opts: [['Loud, feasting, heroes everywhere', 'Odin'], ['Warm, with everyone you love', 'Freyja'], ['Quiet, where disputes end fairly', 'Forseti'], ['By the sea, ships coming in', 'Njörðr']] },
  { q: 'What do people come to you for?', opts: [['Strength when things break', 'Thor'], ['Advice and hard truths', 'Odin'], ['Healing and comfort', 'Eir'], ['A clever way out', 'Loki']] },
  { q: 'Pick a companion:', opts: [['Two ravens', 'Odin'], ['A great wolfhound', 'Týr'], ['Cats', 'Freyja'], ['A golden boar', 'Freyr']] },
];
module.exports.BLOTS = BLOTS;
module.exports.SAGAS = SAGAS;
module.exports.KENNINGS = KENNINGS;
module.exports.NAME_PARTS = NAME_PARTS;
module.exports.GOD_QUIZ = GOD_QUIZ;
