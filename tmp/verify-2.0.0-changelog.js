// Verification for 2.0.0: changelog announcements in an admin-set channel.
// Run from the repo root:
//   node tmp/verify-2.0.0-changelog.js
// (Same ALLOW_PLACEHOLDER_CONFIG the dashboard sets before requiring config;
// needs config.json present — copy config.example.json — and node_modules,
// e.g. symlinked from a checkout that has them. No live server, no live
// Discord, no live MySQL: the poster is exercised with stubbed guilds and
// stubbed guild-settings storage, the version is passed in because
// package.json is still 1.17.1.)
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
const assert = require('assert');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  // --- Version + changelog --------------------------------------------------
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '1.17.1', `package.json version is ${pkg.version}, expected 1.17.1 (coordinator bumps it)`);
  const { loadChangelog } = require('../src/utils/changelog');
  const entries = loadChangelog();
  const entry200 = entries.find((e) => e.version === '2.0.0');
  assert.ok(entry200, 'CHANGELOG.md has no 2.0.0 entry');
  assert.deepStrictEqual(entry200.sections.map((s) => s.title), ['Added', 'Fixed', 'Changed', 'Deploy notes']);
  console.log('version: OK — package.json still 1.17.1; parser reads the real 2.0.0 entry (Added/Fixed/Changed/Deploy notes)');

  // --- node --check on edited files -----------------------------------------
  for (const f of ['src/utils/changelogPoster.js', 'src/utils/guildSettings.js', 'src/utils/database.js', 'src/dashboard.js', 'src/events/premiumReady.js', 'dashboard/public/js/settings.js']) {
    execSync(`node --check ${f}`, { cwd: root, stdio: 'pipe' });
  }
  console.log('syntax: OK — node --check passes on all edited files');

  // --- Storage: columns in schema.sql + startup self-heal -------------------
  const schema = src('sql/schema.sql');
  assert.ok(schema.includes('changelog_channel_id VARCHAR(32) NULL'), 'schema.sql missing changelog_channel_id');
  assert.ok(schema.includes('last_changelog_version VARCHAR(16) NULL'), 'schema.sql missing last_changelog_version');
  const dbSrc = src('src/utils/database.js');
  assert.ok(dbSrc.includes("['guild_settings', 'changelog_channel_id', 'VARCHAR(32) NULL']"), 'self-heal missing changelog_channel_id');
  assert.ok(dbSrc.includes("['guild_settings', 'last_changelog_version', 'VARCHAR(16) NULL']"), 'self-heal missing last_changelog_version');
  const gsSrc = src('src/utils/guildSettings.js');
  for (const name of ['changelogChannelId', 'lastChangelogVersion']) {
    assert.ok(gsSrc.includes(name), `guildSettings.js missing ${name}`);
  }
  assert.ok(gsSrc.includes("'changelog_channel_id', 'last_changelog_version'"), 'guildSettings COLUMNS missing the new columns');
  console.log('storage: OK — both columns in sql/schema.sql, database.js self-heal, and guildSettings.js (defaults/COLUMNS/read/write)');

  // --- Summary embed: short, bounded, covers the key changes ---------------
  const poster = require('../src/utils/changelogPoster');
  const embed = poster.buildChangelogEmbed(entry200).toJSON();
  assert.ok(embed.title.includes('v2.0.0'), `embed title is ${embed.title}`);
  const lines = embed.description.split('\n');
  assert.ok(lines.length <= poster.MAX_LINES, `${lines.length} lines, max ${poster.MAX_LINES}`);
  assert.ok(embed.description.length <= poster.MAX_DESCRIPTION_CHARS, `${embed.description.length} chars, max ${poster.MAX_DESCRIPTION_CHARS}`);
  for (const line of lines) assert.ok(line.length <= poster.MAX_LINE_CHARS + 1, `line over ${poster.MAX_LINE_CHARS} chars: ${line}`);
  assert.ok(!embed.description.includes('Deploy notes'), 'deploy-notes section leaked into the summary');
  for (const key of ['Changelog announcements', 'Startup sweep', 'Backup integrity', 'JSON double-parse']) {
    assert.ok(embed.description.includes(key), `summary does not mention: ${key}`);
  }
  console.log(`summary: OK — ${lines.length} lines, ${embed.description.length} chars, covers changelog announcements / startup sweep / backup integrity / JSON double-parse`);
  console.log('--- real 2.0.0 embed description ---');
  console.log(embed.description);
  console.log('--- end ---');

  // --- Poster behaviour, stubbed Discord + stubbed settings -----------------
  // Fake guild-settings store: guild id -> { changelogChannelId, lastChangelogVersion }.
  const store = {
    gPost: { changelogChannelId: 'chan-post', lastChangelogVersion: '1.17.1' },
    gNone: { changelogChannelId: '', lastChangelogVersion: '' },
    gDone: { changelogChannelId: 'chan-done', lastChangelogVersion: '2.0.0' },
    gGone: { changelogChannelId: 'chan-gone', lastChangelogVersion: '' },
    gFail: { changelogChannelId: 'chan-fail', lastChangelogVersion: '' },
  };
  const sent = [];
  const setCalls = [];
  const deps = {
    getSettings: async (guildId) => ({ ...store[guildId] }),
    setSettings: async (guildId, patch) => {
      setCalls.push({ guildId, patch });
      Object.assign(store[guildId], patch);
      return { saved: true, settings: store[guildId] };
    },
  };
  const fakeChannel = (id, sendImpl) => ({ id, isTextBased: () => true, send: sendImpl });
  const fakeGuild = (id, channel) => ({
    id,
    name: `Guild ${id}`,
    channels: {
      fetch: async (channelId) => {
        if (channelId === 'chan-gone') throw new Error('Unknown Channel');
        if (channel.id !== channelId) throw new Error(`unexpected channel fetch ${channelId}`);
        return channel;
      },
    },
  });
  const postChannel = fakeChannel('chan-post', async (payload) => { sent.push({ guildId: 'gPost', payload }); return { id: 'm1' }; });
  const doneChannel = fakeChannel('chan-done', async () => { throw new Error('should not send'); });
  const failChannel = fakeChannel('chan-fail', async () => { throw new Error('Missing Permissions'); });
  const client = {
    guilds: {
      cache: new Map([
        ['gPost', fakeGuild('gPost', postChannel)],
        ['gNone', fakeGuild('gNone', fakeChannel('chan-none', async () => { throw new Error('should not send'); }))],
        ['gDone', fakeGuild('gDone', doneChannel)],
        ['gGone', fakeGuild('gGone', fakeChannel('chan-gone', async () => { throw new Error('should not send'); }))],
        ['gFail', fakeGuild('gFail', failChannel)],
      ]),
    },
  };
  const result = await poster.postChangelogsOnStartup(client, { version: '2.0.0', entries, ...deps });
  assert.strictEqual(result.posted, 1, `expected 1 posted, got ${JSON.stringify(result)}`);
  assert.strictEqual(result.failed, 1, `expected 1 failed (gFail), got ${JSON.stringify(result)}`);
  assert.strictEqual(result.skipped, 3, `expected 3 skipped, got ${JSON.stringify(result)}`);
  assert.strictEqual(sent.length, 1, 'expected exactly one send');
  assert.strictEqual(sent[0].payload.embeds[0].toJSON().title, '📣 What\'s new in v2.0.0');
  assert.strictEqual(store.gPost.lastChangelogVersion, '2.0.0', 'posted version was not recorded for gPost');
  assert.strictEqual(store.gFail.lastChangelogVersion, '', 'failed send recorded the version (must retry next startup)');
  assert.strictEqual(store.gGone.lastChangelogVersion, '', 'missing channel recorded a version');
  assert.deepStrictEqual(
    result.results.map((r) => `${r.guildId}:${r.status}`).sort(),
    ['gDone:skipped', 'gFail:failed', 'gGone:skipped', 'gNone:skipped', 'gPost:posted'],
    'per-guild statuses wrong',
  );
  console.log('poster: OK — posts once when version differs + channel set; skips no-channel / up-to-date / missing-channel; failed send does not record the version');

  // Posts once per version: a second startup with the recorded version posts nothing.
  sent.length = 0;
  const result2 = await poster.postChangelogsOnStartup(client, { version: '2.0.0', entries, ...deps });
  assert.strictEqual(result2.posted, 0, `second startup posted ${result2.posted}`);
  assert.strictEqual(sent.length, 0, 'second startup sent a message');
  console.log('poster: OK — second startup posts nothing (version already recorded)');

  // No changelog entry for the running version -> nothing posted, no throw.
  const result3 = await poster.postChangelogsOnStartup(client, { version: '9.9.9', entries, ...deps });
  assert.strictEqual(result3.posted, 0, 'unknown version posted');
  console.log('poster: OK — no entry for the running version posts nothing');

  // A failing guild never breaks the startup run: gFail threw on send and
  // the run still completed with the other guilds' results.
  assert.strictEqual(result.results.length, 5, 'startup run did not cover all guilds');
  console.log('poster: OK — one guild failing does not abort the run');

  // --- Dashboard route: validation + persistence wiring ---------------------
  assert.strictEqual(poster.isValidChangelogChannelId('', new Set(['111'])), true, "'' must be valid (none)");
  assert.strictEqual(poster.isValidChangelogChannelId(null, new Set(['111'])), true, 'null must be valid (none)');
  assert.strictEqual(poster.isValidChangelogChannelId('111', new Set(['111', '222'])), true, 'real text channel must be valid');
  assert.strictEqual(poster.isValidChangelogChannelId('999', new Set(['111', '222'])), false, 'unknown id must be invalid');
  assert.strictEqual(poster.isValidChangelogChannelId(111, new Set(['111'])), false, 'non-string must be invalid');
  const dashSrc = src('src/dashboard.js');
  assert.ok(dashSrc.includes("app.post('/api/guilds/:id/log-channels'"), 'log-channels POST route missing');
  assert.ok(dashSrc.includes("if ('changelogChannelId' in body)"), 'route does not handle changelogChannelId');
  assert.ok(dashSrc.includes("rejected.push('changelogChannelId')"), 'route does not reject unknown changelog ids');
  assert.ok(dashSrc.includes('setGuildSettings(req.params.id, { changelogChannelId })'), 'route does not persist the setting');
  assert.ok(dashSrc.includes("changelog=${changelogChannelId || 'none'}"), 'route does not audit the changelog channel');
  const ejsSrc = src('dashboard/views/settings.ejs');
  assert.ok(ejsSrc.includes('name="changelogChannelId"'), 'settings.ejs has no changelog channel picker');
  assert.ok(ejsSrc.includes('settings?.changelogChannelId'), 'settings.ejs does not pre-select the saved channel');
  assert.ok(ejsSrc.includes('<option value="">— none —</option>'), 'picker has no "— none —" option');
  const jsSrc = src('dashboard/public/js/settings.js');
  assert.ok(jsSrc.includes("changelogChannelId: fd.get('changelogChannelId')"), 'settings.js does not send the picker value');
  console.log('dashboard: OK — validator accepts ""/real ids, rejects unknown/non-string; route validates, persists via setGuildSettings, audits; picker renders with "— none —"');

  // --- Startup hook -----------------------------------------------------------
  const readySrc = src('src/events/premiumReady.js');
  assert.ok(readySrc.includes("safeStart('changelog announcements', () => postChangelogsOnStartup(client))"), 'premiumReady does not hook the poster via safeStart');
  console.log('startup: OK — premiumReady hooks postChangelogsOnStartup via safeStart');

  console.log('\nAll 2.0.0 changelog checks passed.');
})().catch((err) => {
  console.error('\nVERIFY FAILED:', err.message);
  process.exit(1);
});
