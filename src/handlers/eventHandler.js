// Auto-loads every event file under src/events/**.
// Each event exports { name, once?, execute }.
const fs = require('fs');
const path = require('path');
const errorLogger = require('../utils/errorLogger');

// 2.0.0 (M-05): a listener that throws/rejects used to surface only as an
// unhandled rejection (and, with the old log-only global handlers, left the
// process half-dead). Log it here instead of letting it escape the
// dispatcher. (H-23 owns the deeper per-listener acknowledgement fixes.)
function invoke(event, file, args, client) {
  let result;
  try {
    result = event.execute(...args, client);
  } catch (err) {
    errorLogger.log({ level: 'error', message: `Event ${event.name} (${file}) threw: ${err?.message || err}`, stack: err?.stack, context: { type: 'eventHandler' } }).catch(() => {});
    return;
  }
  if (result && typeof result.catch === 'function') {
    result.catch((err) => {
      errorLogger.log({ level: 'error', message: `Event ${event.name} (${file}) rejected: ${err?.message || err}`, stack: err?.stack, context: { type: 'eventHandler' } }).catch(() => {});
    });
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

module.exports = { loadEvents };
