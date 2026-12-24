// Test bootstrap — require this FIRST in every test file, before any
// src/ module. Loading command/util modules pulls in src/utils/config.js,
// which exits on placeholder credentials unless setup mode is on (the
// same trick check-deploy.js uses), and exits outright when config.json
// is missing — which it always is in a fresh clone / CI, since it is
// gitignored. Seed it from config.example.json (placeholders only) so
// tests run with no real token and no database: nothing here calls
// initDatabase(), so db.isEnabled() stays false and DB-backed helpers
// take their graceful no-op paths.
process.env.ALLOW_PLACEHOLDER_CONFIG ??= '1';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const configPath = path.join(root, 'config.json');
if (!fs.existsSync(configPath)) {
  fs.copyFileSync(path.join(root, 'config.example.json'), configPath);
}
