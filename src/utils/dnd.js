// Dungeons & Dragons helpers (2.2.0): dice-expression parsing, ability /
// skill checks, and spell lookups against the free D&D 5e SRD API
// (https://www.dnd5eapi.co — no key needed).
const { infoEmbed } = require('./embeds');

const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const ABILITY_NAMES = {
  str: 'Strength', dex: 'Dexterity', con: 'Constitution',
  int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};

// 18 D&D 5e skills -> governing ability.
const SKILLS = {
  acrobatics: 'dex',
  'animal handling': 'wis',
  arcana: 'int',
  athletics: 'str',
  deception: 'cha',
  history: 'int',
  insight: 'wis',
  intimidation: 'cha',
  investigation: 'int',
  medicine: 'wis',
  nature: 'int',
  perception: 'wis',
  performance: 'cha',
  persuasion: 'cha',
  religion: 'int',
  'sleight of hand': 'dex',
  stealth: 'dex',
  survival: 'wis',
};

const SKILL_NAMES = Object.keys(SKILLS);

function titleCase(s) {
  return s.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function abilityModifier(score) {
  return Math.floor((score - 10) / 2);
}

function proficiencyBonus(level) {
  return 2 + Math.floor((level - 1) / 4);
}

function formatModifier(n) {
  return n >= 0 ? `+${n}` : `${n}`;
}

// Parse a dice expression like "2d6+3", "d20", "4d8-1".
// Returns { count, sides, modifier } or null when unreadable.
// Caps: at most 20 dice, sides 2-100, modifier -100..100.
function parseDiceExpression(input) {
  if (typeof input !== 'string') return null;
  const m = input.trim().match(/^(\d*)d(\d+)\s*([+-]\s*\d+)?$/i);
  if (!m) return null;
  const count = m[1] === '' ? 1 : parseInt(m[1], 10);
  const sides = parseInt(m[2], 10);
  const modifier = m[3] ? parseInt(m[3].replace(/\s+/g, ''), 10) : 0;
  if (count < 1 || count > 20) return null;
  if (sides < 2 || sides > 100) return null;
  if (modifier < -100 || modifier > 100) return null;
  return { count, sides, modifier };
}

function rollDie(sides) {
  return 1 + Math.floor(Math.random() * sides);
}

// Roll a parsed expression. mode is 'normal', 'advantage' or
// 'disadvantage' — advantage/disadvantage only applies to d20 dice: each
// d20 is rolled twice and the higher (advantage) or lower (disadvantage)
// roll is kept. Returns { rolls, kept, dropped, total, detail } where
// rolls are the kept die results, dropped the discarded d20s (adv/dis only).
function rollDice(parsed, mode = 'normal') {
  const { count, sides, modifier } = parsed;
  const rolls = [];
  const dropped = [];
  for (let i = 0; i < count; i++) {
    if (mode !== 'normal' && sides === 20) {
      const a = rollDie(20);
      const b = rollDie(20);
      const keepHigh = mode === 'advantage';
      rolls.push(keepHigh ? Math.max(a, b) : Math.min(a, b));
      dropped.push(keepHigh ? Math.min(a, b) : Math.max(a, b));
    } else {
      rolls.push(rollDie(sides));
    }
  }
  const sum = rolls.reduce((a, b) => a + b, 0);
  return { rolls, dropped, total: sum + modifier, modifier };
}

function diceLabel(parsed) {
  const { count, sides, modifier } = parsed;
  return `${count}d${sides}${modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : ''}`;
}

// Normalize a /dnd check input to { kind: 'ability'|'skill', key, ability }.
// Accepts 3-letter ability codes, full ability names, and skill names
// (case-insensitive, extra spaces tolerated). Returns null when unknown.
function parseCheck(input) {
  if (typeof input !== 'string') return null;
  const key = input.trim().toLowerCase().replace(/\s+/g, ' ');
  if (ABILITIES.includes(key)) return { kind: 'ability', key, ability: key };
  const full = Object.entries(ABILITY_NAMES).find(([, name]) => name.toLowerCase() === key);
  if (full) return { kind: 'ability', key: full[0], ability: full[0] };
  if (SKILLS[key]) return { kind: 'skill', key, ability: SKILLS[key] };
  return null;
}

// Validate a comma-separated proficient-skills string from /dnd character.
// Returns { skills: [normalized names] } or { error: '...' }.
function parseProficientSkills(input) {
  if (input == null || String(input).trim() === '') return { skills: [] };
  const raw = String(input).split(',').map((s) => s.trim()).filter(Boolean);
  const names = raw.map((s) => s.toLowerCase().replace(/\s+/g, ' '));
  const bad = raw.filter((_, i) => !SKILLS[names[i]]);
  if (bad.length) {
    return { error: `Unknown skill${bad.length > 1 ? 's' : ''}: ${bad.map((b) => `"${b}"`).join(', ')}. Valid skills: ${SKILL_NAMES.map(titleCase).join(', ')}.` };
  }
  return { skills: [...new Set(names)] };
}

// Character sheet helpers — rows come from the dnd_characters table.
function characterLabel(row) {
  return row.name;
}

function characterSheetEmbed(row) {
  const scores = ABILITIES.map((a) => {
    const mod = abilityModifier(row[a]);
    return `**${ABILITY_NAMES[a].slice(0, 3).toUpperCase()}** ${row[a]} (${formatModifier(mod)})`;
  }).join('  ·  ');
  const skills = row.proficient_skills
    ? row.proficient_skills.split(',').filter(Boolean).map(titleCase).join(', ')
    : '';
  const lines = [
    `**Class:** ${row.class}  ·  **Level:** ${row.level}${row.race ? `  ·  **Race:** ${row.race}` : ''}`,
    `**HP:** ${row.hp_current}/${row.hp_max}  ·  **AC:** ${row.ac}`,
    scores,
    skills ? `**Proficient skills:** ${skills}` : 'No proficient skills set.',
  ];
  return infoEmbed(`🎲 ${row.name}`, lines.join('\n'));
}

// --- Spell lookup (D&D 5e SRD API, no key) ---------------------------------

const SPELL_API_BASE = 'https://www.dnd5eapi.co/api/2014/spells';
const SPELL_TIMEOUT_MS = 5000;

function spellSlug(name) {
  return String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPELL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (res.status === 404) return { status: 404, data: null };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: res.status, data: await res.json() };
  } finally {
    clearTimeout(timer);
  }
}

// Look a spell up by name. Direct slug fetch first; on 404, search by name
// and fetch the first result. Returns { spell } or { error: 'not_found' |
// 'unavailable' }.
async function lookupSpell(name) {
  try {
    const slug = spellSlug(name);
    if (!slug) return { error: 'not_found' };
    let r = await fetchJson(`${SPELL_API_BASE}/${slug}`);
    if (r.status === 404) {
      const search = await fetchJson(`${SPELL_API_BASE}?name=${encodeURIComponent(String(name).trim())}`);
      const first = search.data?.results?.[0];
      if (!first?.index) return { error: 'not_found' };
      r = await fetchJson(`${SPELL_API_BASE}/${first.index}`);
      if (r.status === 404 || !r.data) return { error: 'not_found' };
    }
    if (!r.data) return { error: 'not_found' };
    return { spell: r.data };
  } catch (err) {
    return { error: 'unavailable' };
  }
}

function spellEmbed(spell) {
  const levelLine = spell.level === 0
    ? `${spell.school?.name || 'Unknown'} cantrip`
    : `Level ${spell.level} ${spell.school?.name || 'Unknown'}`;
  const desc = Array.isArray(spell.desc) ? spell.desc.join('\n\n') : String(spell.desc || '');
  const truncated = desc.length > 1500 ? `${desc.slice(0, 1500)}…` : desc;
  const lines = [
    `**${levelLine}**`,
    `**Casting time:** ${spell.casting_time || '—'}  ·  **Range:** ${spell.range || '—'}`,
    `**Components:** ${(spell.components || []).join(', ') || '—'}${spell.material ? ` (${spell.material})` : ''}  ·  **Duration:** ${spell.duration || '—'}`,
    spell.classes?.length ? `**Classes:** ${spell.classes.map((c) => c.name).join(', ')}` : '',
    '',
    truncated || 'No description available.',
  ].filter((l) => l !== '');
  return infoEmbed(`📖 ${spell.name}`, lines.join('\n'));
}

module.exports = {
  ABILITIES, ABILITY_NAMES, SKILLS, SKILL_NAMES, titleCase,
  abilityModifier, proficiencyBonus, formatModifier,
  parseDiceExpression, rollDice, diceLabel,
  parseCheck, parseProficientSkills,
  characterLabel, characterSheetEmbed,
  spellSlug, lookupSpell, spellEmbed,
};
