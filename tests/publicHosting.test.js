require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { checkCommandRateLimit, resetRateLimits } = require('../src/utils/commandRateLimit');
const { KEEP_TABLES, CHILD_DELETES, retentionDays } = require('../src/utils/guildData');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

describe('command rate limits', () => {
  test('burst cap trips, then recovers after the window', () => {
    resetRateLimits();
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) {
      assert.equal(checkCommandRateLimit({ userId: 'u1', guildId: 'g1' }, t0 + i).ok, true);
    }
    const limited = checkCommandRateLimit({ userId: 'u1', guildId: 'g1' }, t0 + 20);
    assert.equal(limited.ok, false);
    assert.equal(limited.scope, 'burst');
    assert.ok(limited.retryAfterSeconds >= 1);
    // A different user in the same guild is unaffected by u1's burst.
    assert.equal(checkCommandRateLimit({ userId: 'u2', guildId: 'g1' }, t0 + 20).ok, true);
    // After 10s the burst window has drained.
    assert.equal(checkCommandRateLimit({ userId: 'u1', guildId: 'g1' }, t0 + 10_001).ok, true);
  });

  test('per-minute user cap trips across bursts', () => {
    resetRateLimits();
    const t0 = 2_000_000;
    // 30 allowed in a minute, spaced to stay under the burst cap.
    for (let i = 0; i < 30; i++) {
      assert.equal(checkCommandRateLimit({ userId: 'u9', guildId: 'g9' }, t0 + i * 1500).ok, true, `attempt ${i}`);
    }
    const limited = checkCommandRateLimit({ userId: 'u9', guildId: 'g9' }, t0 + 30 * 1500);
    assert.equal(limited.ok, false);
    assert.equal(limited.scope, 'user');
  });

  test('dispatcher enforces limits with owner exempt', () => {
    const src = read('src/events/interactionCreate.js');
    assert.ok(src.includes('checkCommandRateLimit'));
    assert.ok(src.includes('if (!owner)'));
  });
});

describe('guild data purge coverage', () => {
  test('keep-list protects enforcement + global tables', () => {
    assert.ok(KEEP_TABLES.has('guild_blacklist'));
    assert.ok(KEEP_TABLES.has('feature_suggestions'));
    assert.ok(KEEP_TABLES.has('departed_guilds'));
  });

  test('child tables without guild_id are purged via parents', () => {
    const children = CHILD_DELETES.map(([c]) => c);
    for (const t of ['event_rsvps', 'giveaway_entries', 'giveaway_winners', 'modmail_messages', 'role_menu_items', 'suggestion_votes']) {
      assert.ok(children.includes(t), t);
    }
  });

  test('retention defaults to 30 days and is configurable', () => {
    const config = require('../src/utils/config');
    const original = config.publicHosting;
    try {
      config.publicHosting = undefined;
      assert.equal(retentionDays(), 30);
      config.publicHosting = { dataRetentionDays: 7 };
      assert.equal(retentionDays(), 7);
      config.publicHosting = { dataRetentionDays: 0 };
      assert.equal(retentionDays(), 0);
    } finally {
      config.publicHosting = original;
    }
  });

  test('leave records departure, join cancels, owner purge command exists', () => {
    assert.ok(read('src/events/guildDelete.js').includes('recordGuildDeparture'));
    assert.ok(read('src/events/guildCreate.js').includes('cancelGuildDeparture'));
    const { commandCatalog } = require('../src/handlers/consolidate');
    const entry = commandCatalog().find((e) => e.toggleKey === 'purge-guild');
    assert.ok(entry, 'purge-guild in catalog');
    assert.equal(entry.displayName, 'owner purge-guild');
  });

  test('message content only stored when a log channel is configured', () => {
    const src = read('src/events/messageLog.js');
    const channelChecks = src.match(/if \(!channel\) return;/g) || [];
    assert.ok(channelChecks.length >= 3, 'all three handlers gate on channel');
    // Channel resolution precedes every insert.
    for (const m of src.matchAll(/INSERT INTO message_logs/g)) {
      const before = src.slice(Math.max(0, m.index - 2000), m.index);
      assert.ok(before.includes('modlogChannel'), 'insert gated by modlogChannel lookup');
    }
  });
});

describe('public landing + legal pages', () => {
  test('landing shows features, invite, support/donate, privacy/terms', () => {
    const home = read('dashboard/views/home.ejs');
    for (const s of ['Moderation', 'Tickets', 'Music', 'Leveling', '/invite', '/donate', '/privacy', '/terms', 'setup wizard']) {
      assert.ok(home.includes(s), s);
    }
  });

  test('privacy states 30-day purge + message-log opt-in; terms cover rate limits', () => {
    const privacy = read('dashboard/views/privacy.ejs');
    assert.ok(privacy.includes('30 days after removal'));
    assert.ok(privacy.includes('message log channel'));
    assert.ok(privacy.includes('quotes@blairsvillenetworksolutions.xyz'));
    const terms = read('dashboard/views/terms.ejs');
    assert.ok(terms.includes('rate limits'));
  });
});
