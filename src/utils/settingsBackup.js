// Settings backup/export for one guild: a portable JSON snapshot of
// the guild_settings config (the keys in guildSettings.DEFAULTS —
// welcome/levels/tickets/automod toggles and friends), exportable
// from the dashboard and importable back into the same guild or a
// different one the importer manages.
//
// Scope, deliberately: ONLY guildSettings keys. Other per-guild
// config lives in its own tables (premium settings, automod rules,
// ticket panels, reaction roles, custom commands, …) and is not in
// this file — the dashboard page says so instead of implying a full
// server clone (that is /serverbackup's job). No secrets can ride
// along: guild settings hold no tokens/passwords, secret-looking keys
// are refused on import, and unknown keys are rejected outright
// rather than silently dropped, so a hand-edited or foreign file
// fails loudly with the offending keys named.
const { DEFAULTS } = require('./guildSettings');

const FORMAT = 'oracle-raven-guild-settings';
const FORMAT_VERSION = 1;

// Bot state, not a setting: importing another guild's
// lastChangelogVersion would suppress its next changelog post.
const EXCLUDED_KEYS = new Set(['lastChangelogVersion']);
const SECRET_KEY = /token|secret|password|passwd|api[-_]?key|credential|private[-_]?key/i;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// DEFAULTS entries that are null need their real type named here.
const NULLABLE_TYPES = {
  warnThreshold: 'number',
  warnAction: 'string',
  inviteMinAccountAgeDays: 'number',
  botThreshold: 'number',
  voiceXpPerMinute: 'number',
};

// String settings with a closed set of valid values (mirrors the
// dashboard settings handler / command choices).
const ENUMS = {
  warnAction: ['timeout', 'kick', 'ban'],
  botAutoAction: ['flag', 'kick', 'ban'],
  verificationMode: ['button', 'captcha'],
  weatherUnits: ['imperial', 'metric'],
  antinukeAction: ['kick', 'ban', 'lockdown'],
};

const MAX_STRING = 4000;
const MAX_ARRAY = 100;
const MAX_OBJECT_ENTRIES = 100;

function exportableKeys() {
  return Object.keys(DEFAULTS).filter((key) => !EXCLUDED_KEYS.has(key) && !SECRET_KEY.test(key));
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function buildExport({ guildId, guildName = '', settings = {}, exportedAt = new Date(), appVersion = '' } = {}) {
  const picked = {};
  for (const key of exportableKeys()) {
    if (key in settings) picked[key] = clone(settings[key]);
  }
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    appVersion: appVersion || null,
    guildId: guildId ? String(guildId) : null,
    guildName: guildName || null,
    exportedAt: (exportedAt instanceof Date ? exportedAt : new Date(exportedAt)).toISOString(),
    settings: picked,
  };
}

function typeOfDefault(key) {
  if (key in NULLABLE_TYPES) return NULLABLE_TYPES[key];
  const value = DEFAULTS[key];
  if (Array.isArray(value)) return 'array';
  return typeof value; // 'string' | 'number' | 'boolean' | 'object'
}

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return `a ${typeof value}`;
}

// Validate one settings value against its DEFAULTS type. Returns an
// error string, or null when the value is acceptable.
function validateValue(key, value) {
  const expected = typeOfDefault(key);
  if (value === null) {
    return key in NULLABLE_TYPES ? null : `${key}: null is not allowed (expected ${expected})`;
  }
  if (expected === 'boolean' && typeof value !== 'boolean') {
    return `${key}: expected a boolean (true/false), got ${describe(value)}`;
  }
  if (expected === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `${key}: expected a number, got ${describe(value)}`;
    }
    if (!Number.isInteger(value)) return `${key}: expected a whole number, got ${value}`;
  }
  if (expected === 'string') {
    if (typeof value !== 'string') return `${key}: expected a string, got ${describe(value)}`;
    if (value.length > MAX_STRING) return `${key}: string is ${value.length} characters (max ${MAX_STRING})`;
    const allowed = ENUMS[key];
    if (allowed && value !== '' && !allowed.includes(value)) {
      return `${key}: "${value}" is not one of ${allowed.join(', ')}`;
    }
  }
  if (expected === 'array') {
    if (!Array.isArray(value)) return `${key}: expected an array of id strings, got ${describe(value)}`;
    if (value.length > MAX_ARRAY) return `${key}: ${value.length} entries (max ${MAX_ARRAY})`;
    const bad = value.find((v) => typeof v !== 'string' || v.length > 64);
    if (bad !== undefined) return `${key}: every entry must be an id string, got ${describe(bad)}`;
  }
  if (expected === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) {
      return `${key}: expected an object, got ${describe(value)}`;
    }
    const entries = Object.entries(value);
    if (entries.length > MAX_OBJECT_ENTRIES) return `${key}: ${entries.length} entries (max ${MAX_OBJECT_ENTRIES})`;
    for (const [k, v] of entries) {
      if (DANGEROUS_KEYS.has(k)) return `${key}: key "${k}" is not allowed`;
      if (k.length > 64) return `${key}: key "${k.slice(0, 32)}…" is too long`;
      if (typeof v !== 'string' && typeof v !== 'number') {
        return `${key}.${k}: expected a string or number, got ${describe(v)}`;
      }
      if (typeof v === 'string' && v.length > 200) return `${key}.${k}: string is too long (max 200)`;
    }
  }
  return null;
}

function deepEqual(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// Validate an import payload (a buildExport() file, or a bare
// settings object) against the target guild's current settings.
// Pure: applies nothing. Returns { ok, errors, warnings, settings
// (the clean patch, only when ok), diff, unchanged, source } where
// diff lists every key whose value would change.
function validateImport(payload, currentSettings = {}) {
  const errors = [];
  const warnings = [];
  let rawSettings;
  let source = { guildId: null, guildName: null, exportedAt: null, appVersion: null };

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: false,
      errors: ['Import must be a JSON object (an exported settings file).'],
      warnings,
      settings: null,
      diff: [],
      unchanged: 0,
      source,
    };
  }
  if ('format' in payload || 'settings' in payload) {
    if (payload.format !== FORMAT) {
      errors.push(
        `Unrecognized format ${JSON.stringify(payload.format ?? null)} — expected "${FORMAT}" (a file from Settings Backup → Export).`,
      );
    }
    if (payload.version !== undefined && payload.version !== FORMAT_VERSION) {
      errors.push(
        `Unsupported export version ${JSON.stringify(payload.version)} — this bot reads version ${FORMAT_VERSION}.`,
      );
    }
    rawSettings = payload.settings;
    source = {
      guildId: payload.guildId ? String(payload.guildId) : null,
      guildName: payload.guildName || null,
      exportedAt: payload.exportedAt || null,
      appVersion: payload.appVersion || null,
    };
    const knownMeta = new Set(['format', 'version', 'appVersion', 'guildId', 'guildName', 'exportedAt', 'settings']);
    const extraMeta = Object.keys(payload).filter((k) => !knownMeta.has(k));
    if (extraMeta.length) warnings.push(`Ignoring unknown top-level field(s): ${extraMeta.join(', ')}.`);
  } else {
    rawSettings = payload;
    warnings.push('No export metadata found — treating the whole file as a bare settings object.');
  }

  if (!rawSettings || typeof rawSettings !== 'object' || Array.isArray(rawSettings)) {
    errors.push('The file has no "settings" object to import.');
    return { ok: false, errors, warnings, settings: null, diff: [], unchanged: 0, source };
  }
  const keys = Object.keys(rawSettings);
  if (!keys.length) errors.push('The settings object is empty — nothing to import.');

  const clean = {};
  for (const key of keys) {
    if (DANGEROUS_KEYS.has(key) || SECRET_KEY.test(key)) {
      errors.push(`${key}: refused — secrets and unsafe keys are never imported.`);
      continue;
    }
    if (EXCLUDED_KEYS.has(key)) {
      errors.push(`${key}: bot state, not a setting — remove it from the file (exports never include it).`);
      continue;
    }
    if (!(key in DEFAULTS)) {
      errors.push(`${key}: unknown setting — not in this bot's guild settings, refusing the whole import.`);
      continue;
    }
    const problem = validateValue(key, rawSettings[key]);
    if (problem) errors.push(problem);
    else clean[key] = clone(rawSettings[key]);
  }

  const diff = [];
  let unchanged = 0;
  if (!errors.length) {
    for (const [key, value] of Object.entries(clean)) {
      const from = key in currentSettings ? clone(currentSettings[key]) : clone(DEFAULTS[key]);
      if (deepEqual(from, value)) unchanged += 1;
      else diff.push({ key, from, to: clone(value) });
    }
    diff.sort((a, b) => a.key.localeCompare(b.key));
  }
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    settings: errors.length === 0 ? clean : null,
    diff,
    unchanged,
    source,
  };
}

// Channel/role ids in the patch that don't exist in the target guild
// (the classic cross-guild import footgun). Warnings, not errors:
// restoring into the same guild before its channels are recreated is
// legitimate, but the admin should see exactly what won't resolve.
const CHANNEL_KEYS = new Set(['mediaChannels', 'autopublishChannels']);
const ROLE_KEYS = new Set(['ticketPingRoleIds', 'antinukeWhitelistRoles']);
const CHANNEL_VALUE_OBJECTS = new Set(['serverStatsChannels']);
const ROLE_VALUE_OBJECTS = new Set(['levelRoles']);

function idWarnings(patch, { channelIds = new Set(), roleIds = new Set() } = {}) {
  const warnings = [];
  const check = (key, id, known, kind) => {
    if (id && !known.has(String(id))) {
      warnings.push(
        `${key}: ${kind} ${id} does not exist in this server — it will be saved as-is and won't work until you point it at a real ${kind}.`,
      );
    }
  };
  for (const [key, value] of Object.entries(patch || {})) {
    if (typeof value === 'string' && value) {
      if (/ChannelId$|CategoryId$/.test(key)) check(key, value, channelIds, 'channel');
      else if (/RoleId$/.test(key)) check(key, value, roleIds, 'role');
    } else if (Array.isArray(value)) {
      if (CHANNEL_KEYS.has(key)) value.forEach((id) => check(key, id, channelIds, 'channel'));
      if (ROLE_KEYS.has(key)) value.forEach((id) => check(key, id, roleIds, 'role'));
    } else if (value && typeof value === 'object') {
      if (CHANNEL_VALUE_OBJECTS.has(key)) Object.values(value).forEach((id) => check(key, id, channelIds, 'channel'));
      if (ROLE_VALUE_OBJECTS.has(key)) Object.values(value).forEach((id) => check(key, id, roleIds, 'role'));
    }
  }
  return warnings;
}

module.exports = {
  FORMAT,
  FORMAT_VERSION,
  EXCLUDED_KEYS,
  exportableKeys,
  buildExport,
  validateImport,
  validateValue,
  idWarnings,
};
