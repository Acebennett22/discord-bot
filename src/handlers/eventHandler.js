// Auto-loads every event file under src/events/**.
// Each event exports { name, once?, execute }.
const fs = require('fs');
const path = require('path');
const errorLogger = require('../utils/errorLogger');

// 2.0.0 (M-05 + H-23): a listener that throws/rejects used to surface
// only as an unhandled rejection (and, with the old log-only global
// handlers, left the process half-dead). Log it here — with the event
// name and file — instead of letting it escape the dispatcher. For
// interactions, also best-effort reply so the user sees a clean failure
// instead of Discord's "interaction failed": the stale-interaction case
// (code 10062, error-log rows #222/#262) is why listeners used to throw
// after slow DB round-trips. The reply is guarded by replied/deferred
// and .catch(() => {}) so a stale interaction never throws a second
// error out of the handler itself.
async function handleListenerError(err, event, file, firstArg) {
  await errorLogger.log({
    level: 'error',
    message: `Event ${event.name} (${file}) failed: ${err?.message || err}`,
    stack: err?.stack,
    context: { type: 'eventHandler', event: firstArg?.constructor?.name || typeof firstArg },
  }).catch(() => {});
  const interaction = firstArg;
  const ephemeral = await ephemeralReplies(interaction.guildId);
  try {
    if (!interaction || typeof interaction.isRepliable !== 'function' || !interaction.isRepliable()) return;
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'Something went wrong while handling that — please try again.', ephemeral }).catch(() => {});
    } else {
      await interaction.reply({ content: 'Something went wrong while handling that — please try again.', ephemeral }).catch(() => {});
    }
  } catch {}
}

function invoke(event, file, args, client) {
  // 2.2.37: translate deprecated `ephemeral` options to flags before any
  // listener (or later-registered collector) can reply. Synchronous and
  // idempotent per interaction; non-interaction args pass through.
  if (args[0] && typeof args[0].isRepliable === 'function') patchInteractionEphemeral(args[0]);
  let result;
  try {
    result = event.execute(...args, client);
  } catch (err) {
    handleListenerError(err, event, file, args[0]);
    return;
  }
  if (result && typeof result.catch === 'function') {
    result.catch((err) => handleListenerError(err, event, file, args[0]));
  }
}

function loadEvents(client) {
  const eventsPath = path.join(__dirname, '..', 'events');
  const files = fs.readdirSync(eventsPath).filter((f) => f.endsWith('.js'));
  let count = 0;
  for (const file of files) {
    const exported = require(path.join(eventsPath, file));
    const events = Array.isArray(exported) ? exported : [exported];
    for (const event of events) {
      if (!event?.name || typeof event.execute !== 'function') {
        console.warn(`[events] Skipping ${file}: missing name or execute().`);
        continue;
      }
      if (event.once) client.once(event.name, (...args) => invoke(event, file, args, client));
      else client.on(event.name, (...args) => invoke(event, file, args, client));
      count++;
    }
  }
  console.log(`[events] Loaded ${count} events.`);
}
const { ephemeralReplies, patchInteractionEphemeral } = require('../utils/ephemeral');

module.exports = { loadEvents };
