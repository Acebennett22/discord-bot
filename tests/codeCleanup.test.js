// 3.2.8 cleanup guard: deprecated discord.js / Node APIs stay out.
// (`ephemeral` shorthand is allowed — utils/ephemeral.js translates it
// to flags centrally before discord.js sees it, since 2.2.37.)
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function jsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : (e.name.endsWith('.js') ? [p] : []);
  });
}

test('no deprecated discord.js or Node APIs in src/dashboard', () => {
  const banned = /\bMessageEmbed\b|\bMessageActionRow\b|\bMessageButton\b|Intents\.FLAGS|Permissions\.FLAGS|\bfetchReply\b|\bnew Buffer\(|url\.parse\(|require\(['"]querystring['"]\)/;
  const root = path.join(__dirname, '..');
  for (const file of [...jsFiles(path.join(root, 'src')),
    ...jsFiles(path.join(root, 'dashboard'))]) {
    assert.ok(!banned.test(fs.readFileSync(file, 'utf8')), file);
  }
});
