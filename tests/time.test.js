require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { parseDuration, formatUptime, parseMessageRef } = require('../src/utils/time');

describe('parseDuration', () => {
  test('parses each default unit to milliseconds', () => {
    assert.equal(parseDuration('45s'), 45_000);
    assert.equal(parseDuration('90m'), 90 * 60_000);
    assert.equal(parseDuration('12h'), 12 * 3_600_000);
    assert.equal(parseDuration('7d'), 7 * 86_400_000);
  });

  test('trims whitespace and ignores case', () => {
    assert.equal(parseDuration('  2H '), 2 * 3_600_000);
    assert.equal(parseDuration('3D'), 3 * 86_400_000);
  });

  test('rejects zero, negatives, compounds, and garbage', () => {
    for (const bad of ['0s', '0d', '-5m', '1h30m', '10', 'm', '', '  ', 'abc', '1.5h', null, undefined]) {
      assert.equal(parseDuration(bad), null, JSON.stringify(bad));
    }
  });

  test('weeks are opt-in per caller (tempban)', () => {
    assert.equal(parseDuration('2w'), null);
    assert.equal(parseDuration('2w', { units: 'smhdw' }), 14 * 86_400_000);
  });

  test('maxMs cap is inclusive at the boundary (tempRoles 365d)', () => {
    const cap = 365 * 86_400_000;
    assert.equal(parseDuration('365d', { maxMs: cap }), cap);
    assert.equal(parseDuration('366d', { maxMs: cap }), null);
  });

  test('restricted unit sets reject other units', () => {
    assert.equal(parseDuration('5m', { units: 'hd' }), null);
    assert.equal(parseDuration('5h', { units: 'hd' }), 5 * 3_600_000);
  });
});

describe('formatUptime', () => {
  const ms = ((1 * 24 + 2) * 60 + 3) * 60_000 + 4_000; // 1d 2h 3m 4s

  test('each style keeps its historical shape', () => {
    assert.equal(formatUptime(ms), '1d 2h 3m');
    assert.equal(formatUptime(ms, { style: 'seconds' }), '1d 2h 3m 4s');
    assert.equal(formatUptime(ms, { style: 'compact' }), '1d 2h');
    assert.equal(formatUptime(2 * 3_600_000 + 3 * 60_000, { style: 'compact' }), '2h 3m');
    assert.equal(formatUptime(3 * 60_000, { style: 'compact' }), '3m');
    assert.equal(formatUptime(ms, { style: 'host' }), '1d 2h 3m');
    assert.equal(formatUptime(3 * 60_000, { style: 'host' }), '3m');
  });

  test('dashboard style with unit s', () => {
    const s = ms / 1000;
    assert.equal(formatUptime(s, { style: 'dashboard', unit: 's' }), '1d 2h 3m');
    assert.equal(formatUptime(2 * 3600 + 3 * 60, { style: 'dashboard', unit: 's' }), '2h 3m');
    assert.equal(formatUptime(3 * 60 + 4, { style: 'dashboard', unit: 's' }), '3m 4s');
    assert.equal(formatUptime(4, { style: 'dashboard', unit: 's' }), '4s');
  });

  test('invalid values read as 0 unless an invalid label is given', () => {
    assert.equal(formatUptime(null), '0d 0h 0m');
    assert.equal(formatUptime(-5), '0d 0h 0m');
    assert.equal(formatUptime(NaN, { style: 'host', invalid: 'unavailable' }), 'unavailable');
    assert.equal(formatUptime(undefined, { style: 'dashboard', unit: 's', invalid: '—' }), '—');
  });
});

describe('parseMessageRef', () => {
  test('parses discord.com and discordapp.com links', () => {
    assert.deepEqual(parseMessageRef('https://discord.com/channels/111/222/333'), {
      guildId: '111',
      channelId: '222',
      messageId: '333',
    });
    assert.deepEqual(parseMessageRef('see https://discordapp.com/channels/111/222/333 please'), {
      guildId: '111',
      channelId: '222',
      messageId: '333',
    });
  });

  test('bare snowflake IDs use the caller guild and no channel', () => {
    const id = '123456789012345678';
    assert.deepEqual(parseMessageRef(id, '999'), { guildId: '999', channelId: null, messageId: id });
    assert.deepEqual(parseMessageRef(`  ${id}  `), { guildId: null, channelId: null, messageId: id });
  });

  test('bare-ID length range is opt-in (quote passes 15-25)', () => {
    assert.equal(parseMessageRef('123456789012345'), null); // 15 digits, default min 17
    assert.equal(
      parseMessageRef('123456789012345', '999', { minIdLength: 15, maxIdLength: 25 }).messageId,
      '123456789012345',
    );
  });

  test('rejects garbage', () => {
    for (const bad of ['', null, undefined, 'hello', '12345', 'channels/1/2/3']) {
      assert.equal(parseMessageRef(bad), null, JSON.stringify(bad));
    }
  });
});
