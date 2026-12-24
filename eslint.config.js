// ESLint flat config. Correctness only — formatting is Prettier's job
// (prettier.config.js), so no stylistic rules here that would fight it.
// Baseline is @eslint/js recommended; the overrides below match how this
// codebase is actually written (CommonJS, Node 22, deliberate empty
// catches for best-effort cleanup).
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  {
    // tmp/ holds historical one-off verify-* scripts for past releases;
    // they are not maintained code and several assert stale counts.
    // Their still-useful invariants live in tests/ now.
    ignores: ['node_modules/**', 'tmp/**', 'backups/**', 'logs/**', 'transcripts/**'],
  },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      // Best-effort cleanup is written as .catch(() => {}) / catch {}
      // all over the bot (deleted messages, missing permissions).
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Unused function arguments are common in Discord event/command
      // signatures; unused locals/imports are still errors.
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      // The one deliberate eval is the owner-only /owner eval command,
      // which carries an eslint-disable-next-line for it.
      'no-eval': 'error',
    },
  },
  {
    // Dashboard browser scripts: vanilla JS, no modules. AceBot is the
    // shared global app.js publishes for the per-page scripts.
    files: ['dashboard/public/**/*.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, AceBot: 'readonly' },
    },
  },
];
