// Auto-loads every event file under src/events/**.
// Each event exports { name, once?, execute }.
const fs = require('fs');
const path = require('path');
const errorLogger = require('../utils/errorLogger');

// 2.0.0 (H-23): every listener runs inside try/catch. Before this, a
// rejection thrown out of an InteractionCreate listener became an
// unhandled rejection logged as "Unhandled rejection: Unknown
// interaction" (code 10062) — error-log rows #222/#262 — because the
// listener did Discord work (DB round-trips) before acknowledging and
// the 3s interaction window expired first. The wrapper logs the error
// and, for interactions, best-effort replies so the user sees a clean
// failure instead of Discord's "interaction failed" — guarded by
// replied/deferred and .catch(() => {}) so a stale interaction never
// throws a second error out of the handler itself.
async function handleListenerError(err, firstArg) {
  await errorLogger.log({
    level: 'error',
    message: `Event listener failed: ${err?.message || err}`,
    stack: err?.stack,
    context: { event: firstArg?.constructor?.name || typeof firstArg },
  }).catch(() => {});
  const interaction = firstArg;
  try {
    if (!interaction || typeof interaction.isRepliable !== 'function' || !interaction.isRepliable()) return;
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'Something went wrong while handling that — please try again.', ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: 'Something went wrong while handling that — please try again.', ephemeral: true }).catch(() => {});
    }
  } catch {}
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
      const run = (...args) => {
        let result;
        try {
          result = event.execute(...args, client);
        } catch (err) {
          handleListenerError(err, args[0]);
          return;
        }
        if (result && typeof result.catch === 'function') {
          result.catch((err) => handleListenerError(err, args[0]));
        }
      };
      if (event.once) client.once(event.name, run);
      else client.on(event.name, run);
      count++;
    }
  }
  console.log(`[events] Loaded ${count} events.`);
}

module.exports = { loadEvents };
