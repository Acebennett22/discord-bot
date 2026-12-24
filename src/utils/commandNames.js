// Built-in command names, from the one catalog in
// src/handlers/consolidate.js (2.2.38 — this used to scan filenames,
// which missed the context menus' real names and every consolidated
// parent). Used by /custom add and the dashboard to refuse custom
// triggers that would collide with a built-in command: flat names,
// toggle keys (file base names), and parent names all count, so a
// trigger can't shadow /mod any more than it could shadow the flat
// ban command. Cached after the first build.
const { commandCatalog } = require('../handlers/consolidate');

let cached = null;

function getCommandNames() {
  if (cached) return cached;
  const names = new Set();
  for (const entry of commandCatalog()) {
    names.add(entry.flatName);
    names.add(entry.toggleKey);
    if (entry.parent) names.add(entry.parent);
  }
  cached = names;
  return names;
}

module.exports = { getCommandNames };
