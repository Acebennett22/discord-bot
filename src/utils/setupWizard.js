// Per-guild auto setup wizard (3.1.1) — dashboard walkthrough that
// configures one feature per step, in plain language, every step
// skippable. This module is the pure core: step definitions, wizard
// state transitions, and turning a submitted step form into the exact
// same settings patches the existing settings pages save. It writes NO
// parallel config storage: every field key below is a key an existing
// save path already owns —
//   guild   -> guildSettings.setGuildSettings (POST /api/guilds/:id/settings)
//   premium -> premiumSettings.setPremiumSettings (POST .../premium)
//   automod -> automod.setSettings (POST .../automod)
//   log     -> logChannels.setLogChannels (POST .../log-channels)
// and the three steps with no settings keys (reaction roles, temp VC,
// feature toggles) go through their existing tables/helpers in the
// dashboard route (reactionRoles.addMapping, tempvc.registerHub,
// featureToggles.setToggle), same as their settings tabs.
//
// The only new storage is the wizard's own progress (which step you are
// on, what was set/skipped, setup-complete flag) in guild_setup_wizard,
// created by the database.js self-heal + sql/schema.sql. Skipping a
// step only records the skip here — it never touches feature settings.
const db = require('./database');
const { parseJsonArray } = require('./jsonColumns');
const { FEATURES } = require('./featureToggles');

// Field types: toggle | channel (text, type 0) | category (type 4) |
// voice (type 2) | role | int | optionalInt (blank = leave unchanged) |
// text | textarea | select. `source` names the existing save path that
// owns the key; `key` is that path's exact settings key.
const STEPS = [
  {
    id: 'welcome',
    title: 'Welcome & goodbye',
    icon: '👋',
    module: 'welcome',
    blurb: 'Greet people when they join and note when they leave. Pick a channel for each and tweak the wording — {user} mentions the member, {server} is this server\'s name, {membercount} is the member count. Turning one off (or skipping) changes nothing else.',
    fields: [
      { key: 'welcomeEnabled', source: 'guild', type: 'toggle', label: 'Welcome messages enabled' },
      { key: 'welcomeChannelId', source: 'guild', type: 'channel', label: 'Welcome channel', emptyLabel: '— none —' },
      { key: 'welcomeMessage', source: 'guild', type: 'textarea', label: 'Welcome message', maxLength: 2000 },
      { key: 'goodbyeEnabled', source: 'guild', type: 'toggle', label: 'Goodbye messages enabled' },
      { key: 'goodbyeChannelId', source: 'guild', type: 'channel', label: 'Goodbye channel', emptyLabel: '— none —' },
      { key: 'goodbyeMessage', source: 'guild', type: 'textarea', label: 'Goodbye message', maxLength: 2000 },
    ],
  },
  {
    id: 'logging',
    title: 'Logging & modlog',
    icon: '📋',
    module: 'logs',
    blurb: 'Logs are your paper trail: joins/leaves, bans and kicks, deleted/edited messages, ticket closes, automod hits. Set one master log channel and every kind of log goes there unless you split them up later on the Log Channels page. The modlog channel is specifically where deleted/edited messages are posted — leave it blank to send those to the master channel too. Use a private staff-only channel for both.',
    fields: [
      { key: 'masterChannelId', source: 'log', type: 'channel', label: 'Master log channel (fallback for every log type)', emptyLabel: '— none —' },
      { key: 'modlogChannelId', source: 'premium', type: 'channel', label: 'Modlog channel (deleted/edited messages)', emptyLabel: '— use master —' },
    ],
  },
  {
    id: 'automod',
    title: 'Automod',
    icon: '🤖',
    module: 'automod',
    blurb: 'Automod watches for spam floods, Discord invite links, and (if you turn it on) all links, then deletes the message and warns or times out the sender. Admins and exempt roles/channels are never touched — set exemptions and banned words later on the Automod page. Safe start: on, block invites, delete + warn.',
    fields: [
      { key: 'enabled', source: 'automod', type: 'toggle', label: 'Automod enabled' },
      { key: 'blockInvites', source: 'automod', type: 'toggle', label: 'Block Discord invite links' },
      { key: 'blockLinks', source: 'automod', type: 'toggle', label: 'Block all links' },
      {
        key: 'spamAction', source: 'automod', type: 'select', label: 'Action on a hit',
        options: [
          ['delete', 'Delete only'],
          ['warn', 'Warn only'],
          ['timeout', 'Timeout only'],
          ['delete_warn', 'Delete + warn'],
          ['delete_timeout', 'Delete + timeout'],
        ],
      },
      { key: 'spamMaxMessages', source: 'automod', type: 'int', label: 'Spam: max messages in the window', min: 2, max: 50 },
      { key: 'spamWindowSeconds', source: 'automod', type: 'int', label: 'Spam: window (seconds)', min: 2, max: 120 },
      { key: 'logChannelId', source: 'automod', type: 'channel', label: 'Automod log channel', emptyLabel: '— use master log channel —' },
    ],
  },
  {
    id: 'tickets',
    title: 'Tickets',
    icon: '🎫',
    module: 'tickets',
    blurb: 'Tickets give members a private channel with staff for help or reports. Pick the category new ticket channels are created under, the support role that can see and claim them, and where close logs/transcripts go. Post the actual ticket panel afterwards with /ticket setup in Discord or the Tickets page.',
    fields: [
      { key: 'ticketCategoryId', source: 'guild', type: 'category', label: 'Ticket category', emptyLabel: '— none —' },
      { key: 'ticketSupportRoleId', source: 'guild', type: 'role', label: 'Ticket support role', emptyLabel: '— none —' },
      { key: 'ticketLogChannelId', source: 'guild', type: 'channel', label: 'Ticket log channel', emptyLabel: '— none —' },
    ],
  },
  {
    id: 'leveling',
    title: 'Leveling',
    icon: '🏆',
    module: 'leveling',
    blurb: 'Members earn XP for chatting (and for time in voice) and level up over time. Level-up messages can post in the channel where they happened, and role-reward announcements can go to a dedicated channel. Role rewards themselves are set on the Leveling page.',
    fields: [
      { key: 'levelUpMessages', source: 'guild', type: 'toggle', label: 'Send level-up messages in-channel' },
      { key: 'levelupChannelId', source: 'guild', type: 'channel', label: 'Level-up announcement channel (role rewards)', emptyLabel: '— none (in-channel only) —' },
      { key: 'voiceXpPerMinute', source: 'guild', type: 'optionalInt', label: 'Voice XP per minute (blank = default)', min: 0, max: 100 },
    ],
  },
  {
    id: 'reactionroles',
    title: 'Reaction roles',
    icon: '🎭',
    module: 'reactionroles',
    special: 'reactionroles',
    blurb: 'Reaction roles let members pick their own roles by clicking a button under a bot message — colors, pings, interests. Add one mapping here: the channel + message ID of a bot-posted message (post one with /reactionroles setup in Discord first), an emoji, and the role it grants. Add more any time on the Reaction Roles page. Leave everything blank and Save if you already have mappings and just want to move on.',
    fields: [
      { key: 'channelId', source: 'special', type: 'channel', label: 'Channel (where the message lives)', emptyLabel: '— pick a channel —' },
      { key: 'messageId', source: 'special', type: 'text', label: 'Message ID (right-click the message → Copy Message ID)', maxLength: 20, placeholder: '123456789012345678' },
      { key: 'emojiUnicode', source: 'special', type: 'text', label: 'Emoji (type a Unicode emoji)', maxLength: 10, placeholder: '🎮' },
      { key: 'roleId', source: 'special', type: 'role', label: 'Role to grant', emptyLabel: '— pick a role —', excludeEveryone: true },
    ],
  },
  {
    id: 'suggestions',
    title: 'Suggestions channel',
    icon: '💡',
    module: 'suggestions',
    blurb: 'Members submit ideas with /suggest server; they land in this channel with 👍/👎 voting, and staff approve, deny, or mark them implemented. Bot feature ideas fan out here too. Clearing the channel later opts this server out.',
    fields: [
      { key: 'suggestionChannelId', source: 'guild', type: 'channel', label: 'Suggestions channel', emptyLabel: '— none —' },
    ],
  },
  {
    id: 'birthdays',
    title: 'Birthday channel',
    icon: '🎂',
    module: 'birthdays',
    blurb: 'Members set their birthday with /birthday set. On the day, the bot posts a birthday embed in this channel at the hour below, and can grant a birthday role for the day.',
    fields: [
      { key: 'birthdayChannelId', source: 'guild', type: 'channel', label: 'Birthday announcement channel', emptyLabel: '— none —' },
      { key: 'birthdayAnnounceHour', source: 'guild', type: 'int', label: 'Announce hour (0–23, bot host local time)', min: 0, max: 23 },
      { key: 'birthdayRoleId', source: 'guild', type: 'role', label: 'Birthday role (granted on the day)', emptyLabel: '— none —' },
    ],
  },
  {
    id: 'starboard',
    title: 'Starboard',
    icon: '⭐',
    module: 'starboard',
    blurb: 'When a message collects enough ⭐ reactions, it gets reposted to the starboard channel as a highlight, with a jump link back to the original. Pick the channel, how many stars it takes, and which emoji counts. No channel = starboard off.',
    fields: [
      { key: 'starboardChannelId', source: 'premium', type: 'channel', label: 'Starboard channel', emptyLabel: '— off —' },
      { key: 'starboardThreshold', source: 'premium', type: 'int', label: 'Stars needed (threshold)', min: 1, max: 25 },
      { key: 'starboardEmoji', source: 'premium', type: 'text', label: 'Star emoji', maxLength: 32 },
    ],
  },
  {
    id: 'tempvc',
    title: 'Temp voice channels',
    icon: '🔊',
    module: 'tempvc',
    special: 'tempvc',
    blurb: 'Joining a hub ("join to create") voice channel spins up a personal voice channel for that member; it deletes itself when empty. Saving here creates the hub voice channel for you in the category you pick — the bot needs Manage Channels permission. Leave the category blank and Save if you already have a hub and just want to move on.',
    fields: [
      { key: 'categoryId', source: 'special', type: 'category', label: 'Category the hub channel is created in', emptyLabel: '— pick a category —' },
      { key: 'name', source: 'special', type: 'text', label: 'Hub channel name', maxLength: 100, placeholder: '➕ Join to Create' },
    ],
  },
  {
    id: 'verification',
    title: 'Verification',
    icon: '✅',
    module: 'verification',
    blurb: 'A gate for new members: they click Verify (or answer a quick math question in captcha mode) in the verification channel and get the member role. Only turn this on once the channel and role are picked and your channel permissions actually hide the server from unverified members — then run /verify setup in Discord to post the Verify panel.',
    fields: [
      { key: 'verificationEnabled', source: 'guild', type: 'toggle', label: 'Verification gate enabled' },
      { key: 'verificationChannelId', source: 'guild', type: 'channel', label: 'Verification channel (where the Verify panel lives)', emptyLabel: '— none —' },
      { key: 'verificationRoleId', source: 'guild', type: 'role', label: 'Role granted after verifying', emptyLabel: '— none —' },
      {
        key: 'verificationMode', source: 'guild', type: 'select', label: 'Mode',
        options: [
          ['button', 'Button — click to verify'],
          ['captcha', 'Captcha — math question in a modal'],
        ],
      },
    ],
  },
  {
    id: 'features',
    title: 'Feature toggles',
    icon: '🧩',
    module: 'commands',
    special: 'features',
    blurb: 'Last step: turn whole feature areas on or off for this server. Everything is on unless you turn it off here — turning a feature off disables its commands in this server only. A feature the bot staff disabled globally stays off and can\'t be re-enabled here. Individual commands can be toggled later on the Commands page.',
    fields: [],
  },
];

const STEP_IDS = STEPS.map((s) => s.id);
const SUMMARY = 'summary';

function stepById(id) {
  return STEPS.find((s) => s.id === id) || null;
}

function stepIndex(id) {
  return STEP_IDS.indexOf(id);
}

// --- Wizard state (pure) ---------------------------------------------------
// { currentStep, done: [stepId], skipped: [stepId], setupComplete,
//   completedAt, completedBy }
function emptyState() {
  return {
    currentStep: STEP_IDS[0],
    done: [],
    skipped: [],
    setupComplete: false,
    completedAt: null,
    completedBy: null,
  };
}

function cleanStepList(list) {
  const seen = new Set();
  const out = [];
  for (const id of Array.isArray(list) ? list : []) {
    if (STEP_IDS.includes(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

// Normalize anything read back from the DB (JSON columns may arrive
// parsed or as strings; older/partial rows must never crash the page).
function normalizeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object') return state;
  if (STEP_IDS.includes(raw.currentStep) || raw.currentStep === SUMMARY) {
    state.currentStep = raw.currentStep;
  }
  state.done = cleanStepList(raw.done);
  // A step is done XOR skipped — done wins if a row somehow has both.
  state.skipped = cleanStepList(raw.skipped).filter((id) => !state.done.includes(id));
  state.setupComplete = Boolean(raw.setupComplete);
  state.completedAt = raw.completedAt || null;
  state.completedBy = raw.completedBy || null;
  return state;
}

function pendingSteps(state) {
  return STEP_IDS.filter((id) => !state.done.includes(id) && !state.skipped.includes(id));
}

function progress(state) {
  const settled = state.done.length + state.skipped.length;
  return { settled, total: STEP_IDS.length, percent: Math.round((settled / STEP_IDS.length) * 100) };
}

// One state transition. Actions:
//   save / skip — settle `stepId` and advance to the next step (or the
//                 summary after the last). The caller applies the
//                 settings patch for `save` BEFORE recording this, and
//                 applies nothing at all for `skip`.
//   back        — move to the previous step without settling anything
//                 (from the summary: the last step; from step 1: stays).
//   goto        — jump to a step (sidebar) without settling anything.
//   finish      — from the summary with nothing pending: mark the guild
//                 setup-complete. Refused (state unchanged) while any
//                 step is still pending.
//   restart     — re-run: clear done/skipped, back to step 1. The
//                 setup-complete flag stays set (setup WAS completed;
//                 abandoning a re-run must not un-complete the guild).
// Returns { state, next } where next is a step id or SUMMARY, or
// { state, error } for a refused finish. Input state is never mutated.
function applyAction(rawState, stepId, action, actorId) {
  const state = normalizeState(rawState);
  const nextAfter = (id) => {
    const i = stepIndex(id);
    return i >= 0 && i < STEP_IDS.length - 1 ? STEP_IDS[i + 1] : SUMMARY;
  };
  if (action === 'save' || action === 'skip') {
    if (!STEP_IDS.includes(stepId)) return { state, error: 'Unknown wizard step.' };
    const done = state.done.filter((id) => id !== stepId);
    const skipped = state.skipped.filter((id) => id !== stepId);
    (action === 'save' ? done : skipped).push(stepId);
    const next = nextAfter(stepId);
    return { state: { ...state, done, skipped, currentStep: next }, next };
  }
  if (action === 'back') {
    const i = stepId === SUMMARY ? STEP_IDS.length - 1 : stepIndex(stepId) - 1;
    const next = STEP_IDS[Math.max(0, i)];
    return { state: { ...state, currentStep: next }, next };
  }
  if (action === 'goto') {
    if (!STEP_IDS.includes(stepId) && stepId !== SUMMARY) return { state, error: 'Unknown wizard step.' };
    return { state: { ...state, currentStep: stepId }, next: stepId };
  }
  if (action === 'finish') {
    const pending = pendingSteps(state);
    if (pending.length) {
      const titles = pending.map((id) => stepById(id).title).join(', ');
      return { state, error: `Still to visit: ${titles}. Save or skip each step, then finish.` };
    }
    return {
      state: {
        ...state,
        currentStep: SUMMARY,
        setupComplete: true,
        completedAt: new Date().toISOString(),
        completedBy: actorId || state.completedBy,
      },
      next: SUMMARY,
    };
  }
  if (action === 'restart') {
    return {
      state: { ...state, done: [], skipped: [], currentStep: STEP_IDS[0] },
      next: STEP_IDS[0],
    };
  }
  return { state, error: 'Unknown wizard action.' };
}

// Summary rows for the final page: every step, set/skipped/pending,
// with the settings module to tweak it afterwards.
function summaryRows(state) {
  const s = normalizeState(state);
  return STEPS.map((step) => ({
    id: step.id,
    title: step.title,
    icon: step.icon,
    module: step.module,
    status: s.done.includes(step.id) ? 'done' : s.skipped.includes(step.id) ? 'skipped' : 'pending',
  }));
}

// --- Step form -> settings patches (pure) ----------------------------------
// ctx: { channels: [{id, type}], roles: [{id}], guildId } — the guild's
// real channels/roles, same validation the settings endpoints do: an id
// that is not in this guild (or the wrong channel type) is an error,
// never silently dropped. Returns { ok, errors, patches, special }:
// patches keyed by save-path source, special for the three steps whose
// save is not a settings patch. Nothing is applied here.
const CHANNEL_TYPES = { channel: 0, category: 4, voice: 2 };

function buildStepPatch(stepId, body, ctx = {}) {
  const step = stepById(stepId);
  if (!step) return { ok: false, errors: ['Unknown wizard step.'], patches: {}, special: null };
  const input = body || {};
  const channels = Array.isArray(ctx.channels) ? ctx.channels : [];
  const roles = Array.isArray(ctx.roles) ? ctx.roles : [];
  const errors = [];
  const patches = {};
  const special = {};
  const put = (field, value) => {
    if (field.source === 'special') { special[field.key] = value; return; }
    if (!patches[field.source]) patches[field.source] = {};
    patches[field.source][field.key] = value;
  };

  for (const field of step.fields) {
    const raw = input[field.key];
    if (field.type === 'toggle') {
      put(field, raw === true || raw === 'true' || raw === 'on');
    } else if (field.type in CHANNEL_TYPES) {
      const value = raw == null ? '' : String(raw);
      if (value === '') put(field, '');
      else if (channels.some((c) => c.id === value && c.type === CHANNEL_TYPES[field.type])) put(field, value);
      else errors.push(`${field.label}: that channel does not exist in this server.`);
    } else if (field.type === 'role') {
      const value = raw == null ? '' : String(raw);
      if (value === '') put(field, '');
      else if (field.excludeEveryone && value === ctx.guildId) errors.push(`${field.label}: the @everyone role cannot be used here.`);
      else if (roles.some((r) => r.id === value)) put(field, value);
      else errors.push(`${field.label}: that role does not exist in this server.`);
    } else if (field.type === 'int' || field.type === 'optionalInt') {
      if ((raw == null || raw === '') && field.type === 'optionalInt') continue; // leave unchanged
      const n = parseInt(raw, 10);
      if (Number.isNaN(n) || String(raw).trim() === '' || n < field.min || n > field.max) {
        errors.push(`${field.label}: give a whole number from ${field.min} to ${field.max}.`);
      } else put(field, n);
    } else if (field.type === 'select') {
      const value = raw == null ? '' : String(raw);
      if (field.options.some(([v]) => v === value)) put(field, value);
      else errors.push(`${field.label}: pick one of the listed options.`);
    } else if (field.type === 'text' || field.type === 'textarea') {
      const value = raw == null ? '' : String(raw);
      if (field.maxLength && value.length > field.maxLength) {
        errors.push(`${field.label}: keep it to ${field.maxLength} characters or fewer.`);
      } else put(field, field.type === 'text' ? value.trim() : value);
    }
  }

  // Cross-field rules: never save a step into a broken half-on state.
  if (!errors.length) {
    const guild = patches.guild || {};
    if (stepId === 'welcome') {
      if (guild.welcomeEnabled && !guild.welcomeChannelId) errors.push('Welcome messages are on but no welcome channel is picked — pick one, turn welcome off, or Skip this step.');
      if (guild.goodbyeEnabled && !guild.goodbyeChannelId) errors.push('Goodbye messages are on but no goodbye channel is picked — pick one, turn goodbye off, or Skip this step.');
    }
    if (stepId === 'verification' && guild.verificationEnabled) {
      if (!guild.verificationChannelId) errors.push('Verification is on but no verification channel is picked — pick one, turn it off, or Skip this step.');
      if (!guild.verificationRoleId) errors.push('Verification is on but no role is picked to grant — pick one, turn it off, or Skip this step.');
    }
    if (stepId === 'starboard' && patches.premium && !patches.premium.starboardEmoji) {
      errors.push('Star emoji: give an emoji (⭐ is the default), or Skip this step.');
    }
    if (stepId === 'reactionroles') {
      const filled = ['channelId', 'messageId', 'emojiUnicode', 'roleId'].filter((k) => special[k]);
      if (filled.length && filled.length < 4) {
        errors.push('Reaction roles: fill in channel, message ID, emoji, and role — or clear them all and Skip.');
      } else if (filled.length === 4 && !/^\d{17,20}$/.test(special.messageId)) {
        errors.push('Message ID: give the 17–20 digit ID of a bot-posted message.');
      }
    }
    if (stepId === 'tempvc' && special.categoryId && special.name && special.name.length > 100) {
      errors.push('Hub channel name: keep it to 100 characters or fewer.');
    }
  }

  return { ok: errors.length === 0, errors, patches, special: step.special ? special : null };
}

// Feature toggles step (pure): current is { feature: { enabled,
// globalOff } } for every FEATURES entry; the form posts
// feature_<name>=true for each checked box (absence = off). Returns
// only the changes — saving the step untouched writes nothing, and a
// globally-off feature is never written (a per-guild row cannot
// override the global off; see featureToggles.isEnabled).
function buildFeatureChanges(body, current) {
  const input = body || {};
  const changes = [];
  for (const feature of FEATURES) {
    const cur = (current || {})[feature] || { enabled: true, globalOff: false };
    if (cur.globalOff) continue;
    const want = input[`feature_${feature}`] === true
      || input[`feature_${feature}`] === 'true'
      || input[`feature_${feature}`] === 'on';
    if (want !== Boolean(cur.enabled)) changes.push({ feature, enabled: want });
  }
  return changes;
}

// Effective per-feature state from raw feature_toggles rows
// ([{ feature, guild_id, enabled }], guild_id '' = global).
function featureStatesFromRows(rows) {
  const states = {};
  for (const feature of FEATURES) states[feature] = { enabled: true, globalOff: false };
  for (const row of rows || []) {
    const s = states[row.feature];
    if (!s) continue;
    if (row.enabled === 0) {
      s.enabled = false;
      if (!row.guild_id) s.globalOff = true;
    }
  }
  return states;
}

// --- Persistence -------------------------------------------------------------
// guild_setup_wizard, one row per guild. When MySQL is down the state
// lives in this process's memory (same graceful degradation as
// guildSettings) so the wizard still walks; resume across a dashboard
// restart needs the database, like every other setting.
const memoryStates = new Map();

async function getWizardState(guildId) {
  if (!db.isEnabled()) return normalizeState(memoryStates.get(guildId));
  const rows = await db.query(
    'SELECT current_step, done_steps, skipped_steps, setup_complete, completed_at, completed_by FROM guild_setup_wizard WHERE guild_id = ?',
    [guildId],
  );
  const r = rows?.[0];
  if (!r) return emptyState();
  return normalizeState({
    currentStep: r.current_step,
    done: parseJsonArray(r.done_steps, []),
    skipped: parseJsonArray(r.skipped_steps, []),
    setupComplete: r.setup_complete === 1,
    completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
    completedBy: r.completed_by || null,
  });
}

async function saveWizardState(guildId, rawState, actorId) {
  const state = normalizeState(rawState);
  if (!db.isEnabled()) {
    memoryStates.set(guildId, state);
    return { saved: false, state };
  }
  const { error } = await db.queryDetailed(
    `INSERT INTO guild_setup_wizard
       (guild_id, current_step, done_steps, skipped_steps, setup_complete, completed_at, completed_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       current_step = VALUES(current_step),
       done_steps = VALUES(done_steps),
       skipped_steps = VALUES(skipped_steps),
       setup_complete = VALUES(setup_complete),
       completed_at = VALUES(completed_at),
       completed_by = VALUES(completed_by),
       updated_by = VALUES(updated_by)`,
    [
      guildId,
      state.currentStep,
      JSON.stringify(state.done),
      JSON.stringify(state.skipped),
      state.setupComplete ? 1 : 0,
      state.completedAt ? new Date(state.completedAt) : null,
      state.completedBy || null,
      actorId || null,
    ],
  );
  if (error) {
    console.warn('[setupWizard] saveWizardState failed:', error.message);
    return { saved: false, state };
  }
  return { saved: true, state };
}

// Dashboard link to a guild's wizard, for /utility setup. Absolute
// when dashboard.publicUrl is configured, otherwise the relative path
// as text (same convention as supportNotify.supportPageUrl).
function wizardUrl(publicUrl, guildId) {
  const base = String(publicUrl || '').replace(/\/$/, '');
  return `${base}/guilds/${guildId}/setup-wizard`;
}

module.exports = {
  wizardUrl,
  STEPS,
  STEP_IDS,
  SUMMARY,
  stepById,
  emptyState,
  normalizeState,
  pendingSteps,
  progress,
  applyAction,
  summaryRows,
  buildStepPatch,
  buildFeatureChanges,
  featureStatesFromRows,
  getWizardState,
  saveWizardState,
};
