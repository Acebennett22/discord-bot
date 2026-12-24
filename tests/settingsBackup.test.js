require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS } = require('../src/utils/guildSettings');
const {
  FORMAT,
  FORMAT_VERSION,
  exportableKeys,
  buildExport,
  validateImport,
  idWarnings,
} = require('../src/utils/settingsBackup');

describe('settings export', () => {
  test('carries format/version/guild/exportedAt metadata and only known keys', () => {
    const payload = buildExport({
      guildId: '111',
      guildName: 'Test Guild',
      settings: { ...DEFAULTS, welcomeChannelId: '222', token: 'nope', somethingElse: 1 },
      exportedAt: new Date('2026-12-24T12:00:00Z'),
      appVersion: '3.1.0',
    });
    assert.equal(payload.format, FORMAT);
    assert.equal(payload.version, FORMAT_VERSION);
    assert.equal(payload.guildId, '111');
    assert.equal(payload.guildName, 'Test Guild');
    assert.equal(payload.exportedAt, '2026-12-24T12:00:00.000Z');
    assert.equal(payload.appVersion, '3.1.0');
    assert.equal(payload.settings.welcomeChannelId, '222');
    assert.ok(!('token' in payload.settings), 'secrets never export');
    assert.ok(!('somethingElse' in payload.settings), 'unknown keys never export');
    assert.ok(!('lastChangelogVersion' in payload.settings), 'bot state does not export');
    for (const key of Object.keys(payload.settings)) assert.ok(key in DEFAULTS, key);
  });

  test('exportable keys are exactly DEFAULTS minus excluded state', () => {
    const keys = exportableKeys();
    assert.ok(keys.includes('welcomeEnabled'));
    assert.ok(!keys.includes('lastChangelogVersion'));
    assert.equal(keys.length, Object.keys(DEFAULTS).length - 1);
  });

  test('export is a deep copy (mutating it cannot touch live settings)', () => {
    const settings = { ...DEFAULTS, mediaChannels: ['1'] };
    const payload = buildExport({ guildId: '1', settings });
    payload.settings.mediaChannels.push('2');
    assert.deepEqual(settings.mediaChannels, ['1']);
  });
});

describe('settings import validation', () => {
  const current = { ...DEFAULTS, welcomeChannelId: '100', welcomeEnabled: true, lotteryTicketPrice: 100 };

  test('valid export previews a diff and counts unchanged keys', () => {
    const payload = buildExport({
      guildId: '999',
      settings: { ...current, welcomeChannelId: '200', lotteryTicketPrice: 250 },
    });
    const result = validateImport(payload, current);
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(
      result.diff.map((d) => d.key),
      ['lotteryTicketPrice', 'welcomeChannelId'],
    );
    assert.equal(result.diff.find((d) => d.key === 'welcomeChannelId').from, '100');
    assert.equal(result.diff.find((d) => d.key === 'welcomeChannelId').to, '200');
    assert.ok(result.unchanged > 0);
    assert.equal(result.source.guildId, '999');
    assert.equal(result.settings.welcomeChannelId, '200');
  });

  test('partial import only touches keys present in the file', () => {
    const result = validateImport({ format: FORMAT, version: 1, settings: { prefix: '!' } }, current);
    assert.equal(result.ok, true);
    assert.deepEqual(Object.keys(result.settings), ['prefix']);
    assert.deepEqual(
      result.diff.map((d) => d.key),
      ['prefix'],
    );
  });

  test('bare settings object is accepted with a metadata warning', () => {
    const result = validateImport({ prefix: '?' }, current);
    assert.equal(result.ok, true);
    assert.match(result.warnings.join(' '), /bare settings/);
  });

  test('unknown keys refuse the whole import and are named', () => {
    const result = validateImport(
      { format: FORMAT, version: 1, settings: { prefix: '!', nopeKey: 1, alsoNope: 2 } },
      current,
    );
    assert.equal(result.ok, false);
    assert.equal(result.settings, null);
    assert.match(result.errors.join('\n'), /nopeKey: unknown setting/);
    assert.match(result.errors.join('\n'), /alsoNope: unknown setting/);
  });

  test('secret-looking and dangerous keys are refused', () => {
    for (const key of ['token', 'clientSecret', 'apiKey', '__proto__']) {
      const payload = JSON.parse(`{"format":"${FORMAT}","version":1,"settings":{"${key}":"x"}}`);
      const result = validateImport(payload, current);
      assert.equal(result.ok, false, key);
      assert.match(result.errors.join('\n'), /refused/, key);
    }
  });

  test('bot state (lastChangelogVersion) is refused with an explanation', () => {
    const result = validateImport({ format: FORMAT, version: 1, settings: { lastChangelogVersion: '3.1.0' } }, current);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /bot state/);
  });

  test('type mismatches are rejected per key with expected/actual', () => {
    const cases = [
      [{ welcomeEnabled: 'yes' }, /welcomeEnabled: expected a boolean/],
      [{ lotteryTicketPrice: '100' }, /lotteryTicketPrice: expected a number/],
      [{ lotteryTicketPrice: 1.5 }, /lotteryTicketPrice: expected a whole number/],
      [{ welcomeMessage: 42 }, /welcomeMessage: expected a string/],
      [{ welcomeMessage: null }, /welcomeMessage: null is not allowed/],
      [{ mediaChannels: '123' }, /mediaChannels: expected an array/],
      [{ mediaChannels: [123] }, /mediaChannels: every entry must be an id string/],
      [{ levelRoles: [] }, /levelRoles: expected an object/],
      [{ levelRoles: { 5: { nested: true } } }, /levelRoles\.5: expected a string or number/],
    ];
    for (const [settings, pattern] of cases) {
      const result = validateImport({ format: FORMAT, version: 1, settings }, current);
      assert.equal(result.ok, false, JSON.stringify(settings));
      assert.match(result.errors.join('\n'), pattern);
    }
  });

  test('nullable settings accept null and their real type, reject the rest', () => {
    assert.equal(validateImport({ warnThreshold: null, warnAction: null }, current).ok, true);
    assert.equal(validateImport({ warnThreshold: 3, warnAction: 'kick' }, current).ok, true);
    assert.equal(validateImport({ warnThreshold: '3' }, current).ok, false);
    assert.equal(validateImport({ warnAction: 'explode' }, current).ok, false);
  });

  test('enum settings reject values outside the closed set', () => {
    assert.equal(validateImport({ weatherUnits: 'metric' }, current).ok, true);
    const bad = validateImport({ weatherUnits: 'kelvin' }, current);
    assert.equal(bad.ok, false);
    assert.match(bad.errors.join('\n'), /weatherUnits: "kelvin" is not one of imperial, metric/);
    assert.equal(validateImport({ antinukeAction: 'lockdown' }, current).ok, true);
    assert.equal(validateImport({ antinukeAction: 'nuke' }, current).ok, false);
  });

  test('wrong format, wrong version, empty and non-object payloads fail clearly', () => {
    assert.match(
      validateImport({ format: 'other', settings: { prefix: '!' } }, current).errors.join('\n'),
      /Unrecognized format/,
    );
    assert.match(
      validateImport({ format: FORMAT, version: 99, settings: { prefix: '!' } }, current).errors.join('\n'),
      /Unsupported export version/,
    );
    assert.match(validateImport({ format: FORMAT, version: 1, settings: {} }, current).errors.join('\n'), /empty/);
    assert.equal(validateImport(null, current).ok, false);
    assert.equal(validateImport([1, 2], current).ok, false);
    assert.equal(validateImport('nope', current).ok, false);
  });

  test('round trip: export then import into defaults diffs only real changes', () => {
    const source = { ...DEFAULTS, welcomeChannelId: '555', aiEnabled: true, levelRoles: { 5: '777' } };
    const payload = buildExport({ guildId: '1', settings: source });
    const result = validateImport(payload, { ...DEFAULTS });
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.diff.map((d) => d.key),
      ['aiEnabled', 'levelRoles', 'welcomeChannelId'],
    );
  });
});

describe('cross-guild id warnings', () => {
  test('channel/role ids missing from the target guild warn, present ids do not', () => {
    const warnings = idWarnings(
      {
        welcomeChannelId: 'known-channel',
        logChannelId: 'missing-channel',
        djRoleId: 'missing-role',
        mediaChannels: ['known-channel', 'gone'],
        ticketPingRoleIds: ['known-role'],
        levelRoles: { 5: 'gone-role' },
        prefix: '!',
      },
      { channelIds: new Set(['known-channel']), roleIds: new Set(['known-role']) },
    );
    const text = warnings.join('\n');
    assert.match(text, /logChannelId: channel missing-channel does not exist/);
    assert.match(text, /djRoleId: role missing-role does not exist/);
    assert.match(text, /mediaChannels: channel gone does not exist/);
    assert.match(text, /levelRoles: role gone-role does not exist/);
    assert.ok(!text.includes('known-channel'));
    assert.ok(!text.includes('known-role'));
    assert.equal(warnings.length, 4);
  });

  test('empty ids never warn', () => {
    assert.deepEqual(idWarnings({ welcomeChannelId: '', djRoleId: '' }, {}), []);
  });
});
