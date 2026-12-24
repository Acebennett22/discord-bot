// 2.1.8: whether command replies in a guild should be ephemeral (only
// the person who ran the command sees them). Staff toggle it in General
// settings; on by default, so commands stay quiet unless a server opts
// out. Reads through getGuildSettings, so the 60s cache applies and a
// dashboard change takes effect within a minute, no restart needed.
// DMs (no guild) always read true — ephemeral is meaningless there, and
// the flag is ignored by Discord in DMs anyway.
const { MessageFlags, MessageFlagsBitField } = require('discord.js');
const { getGuildSettings } = require('./guildSettings');

async function ephemeralReplies(guildId) {
  if (!guildId) return true;
  const settings = await getGuildSettings(guildId).catch(() => null);
  return settings ? settings.ephemeralCommands !== false : true;
}

// 2.2.37: discord.js deprecated the `ephemeral` reply option in favour of
// `flags: MessageFlags.Ephemeral` (it prints a deprecation warning). Rather
// than rewriting ~1,300 call sites that pass `{ ephemeral, ... }` (the guild
// toggle shorthand), translate centrally: eventHandler.invoke() patches
// every interaction before any listener runs — it is the single choke point
// for all 25 InteractionCreate listeners, and its listeners are registered
// at load, before any message-component/modal collector, so collector
// interactions are patched before their collector handler runs too.
// Call sites keep writing `ephemeral`; discord.js only ever sees `flags`.
// The caller's options object is never mutated (payloads are sometimes
// reused), and an existing `flags` is merged, never overwritten — there
// are currently no call sites passing `flags`, so no double-flag conflicts.
function translateEphemeralOptions(options, allowEphemeral = true) {
  if (!options || typeof options !== 'object' || !('ephemeral' in options)) return options;
  const { ephemeral, ...rest } = options;
  // editReply/update/showModal: ephemeral is a no-op there (visibility is
  // fixed by the original reply/defer) — strip it, never add the flag.
  if (!allowEphemeral || !ephemeral) return rest;
  if (rest.flags == null) rest.flags = MessageFlags.Ephemeral;
  else if (typeof rest.flags === 'number') rest.flags |= MessageFlags.Ephemeral;
  else if (typeof rest.flags === 'bigint') rest.flags |= BigInt(MessageFlags.Ephemeral);
  else if (Array.isArray(rest.flags)) {
    if (!rest.flags.includes(MessageFlags.Ephemeral)) rest.flags = [...rest.flags, MessageFlags.Ephemeral];
  } else if (typeof rest.flags === 'string') rest.flags = [rest.flags, MessageFlags.Ephemeral];
  else if (rest.flags instanceof MessageFlagsBitField) {
    rest.flags = new MessageFlagsBitField(rest.flags).add(MessageFlags.Ephemeral);
  }
  return rest;
}

const EPHEMERAL_METHODS = ['reply', 'deferReply', 'followUp'];
const STRIP_METHODS = ['editReply', 'update', 'deferUpdate', 'showModal'];

function patchInteractionEphemeral(interaction) {
  if (!interaction || interaction.__ephemeralFlagsPatched) return interaction;
  try { interaction.__ephemeralFlagsPatched = true; } catch { return interaction; }
  for (const method of [...EPHEMERAL_METHODS, ...STRIP_METHODS]) {
    if (typeof interaction[method] !== 'function') continue;
    const original = interaction[method].bind(interaction);
    const allow = EPHEMERAL_METHODS.includes(method);
    try {
      interaction[method] = (...args) => original(translateEphemeralOptions(args[0], allow), ...args.slice(1));
    } catch { /* read-only in some discord.js paths — leave unpatched */ }
  }
  return interaction;
}

module.exports = { ephemeralReplies, translateEphemeralOptions, patchInteractionEphemeral };
