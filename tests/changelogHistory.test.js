require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const {
  postAllChangelogHistory,
  chunkHistoryEntries,
  scanPostedVersions,
} = require('../src/utils/changelogPoster');
const changelogRefresh = require('../src/commands/changelog/changelog-refresh');

// 3.2.6: /changelog-refresh all:true posts the full changelog history
// oldest→newest into the server's changelog channel. Public command —
// any Manage Server admin in any server. Duplicates already in the
// channel are skipped (resumable), sends are chunked + paced.

function entry(version, bullet) {
  return {
    version,
    date: '2026-12-24',
    sections: [{ title: 'Added', items: [bullet || `Feature in ${version}.`] }],
  };
}

function fakeGuild({ history = [], failOnSend = -1 } = {}) {
  const sent = [];
  let sendCount = 0;
  const channel = {
    id: 'chan1',
    name: 'changelog',
    isTextBased: () => true,
    messages: {
      async fetch({ limit, before }) {
        const start = before ? history.findIndex((m) => m.id === before) + 1 : 0;
        return history.slice(start, start + limit);
      },
    },
    async send(payload) {
      sendCount += 1;
      if (sendCount === failOnSend) throw new Error('Missing Permissions');
      sent.push(payload);
      return { id: `sent${sendCount}` };
    },
  };
  return {
    id: 'guild1',
    name: 'Test Guild',
    client: { user: { id: 'bot1' } },
    channels: { fetch: async () => channel },
    sent,
    channel,
  };
}

function botHistoryMessage(id, version) {
  return { id, author: { id: 'bot1', bot: true }, embeds: [{ title: `📣 What's new in v${version}` }] };
}

const deps = (overrides = {}) => ({
  getSettings: async () => ({ changelogChannelId: 'chan1', lastChangelogVersion: '' }),
  setSettings: async () => ({ saved: true }),
  delayMs: 0,
  ...overrides,
});

describe('changelog history backfill', () => {
  test('posts every entry oldest to newest and records the newest watermark', async () => {
    const guild = fakeGuild();
    let recorded = null;
    const result = await postAllChangelogHistory(guild, deps({
      entries: [entry('3.0.0'), entry('1.0.0'), entry('2.0.0')], // file order is newest-first
      setSettings: async (id, patch) => { recorded = patch; return { saved: true }; },
    }));
    assert.equal(result.status, 'posted');
    assert.equal(result.postedCount, 3);
    assert.equal(result.skippedCount, 0);
    assert.equal(result.firstVersion, '1.0.0');
    assert.equal(result.lastVersion, '3.0.0');
    const titles = guild.sent.flatMap((p) => p.embeds.map((e) => e.title));
    assert.deepEqual(titles, [
      "📣 What's new in v1.0.0",
      "📣 What's new in v2.0.0",
      "📣 What's new in v3.0.0",
    ]);
    assert.equal(recorded.lastChangelogVersion, '3.0.0');
    // Link button only on the final message.
    assert.ok(guild.sent[guild.sent.length - 1].components?.length);
  });

  test('skips versions already posted in the channel (resumable, no duplicates)', async () => {
    const guild = fakeGuild({ history: [botHistoryMessage('m2', '2.0.0'), botHistoryMessage('m1', '1.0.0')] });
    const result = await postAllChangelogHistory(guild, deps({
      entries: [entry('3.0.0'), entry('2.0.0'), entry('1.0.0')],
    }));
    assert.equal(result.status, 'posted');
    assert.equal(result.postedCount, 1);
    assert.equal(result.skippedCount, 2);
    const titles = guild.sent.flatMap((p) => p.embeds.map((e) => e.title));
    assert.deepEqual(titles, ["📣 What's new in v3.0.0"]);
  });

  test('scan ignores other authors and non-changelog embeds, pages history', async () => {
    const history = [
      { id: 'a', author: { id: 'user1', bot: false }, embeds: [{ title: "📣 What's new in v9.9.9" }] },
      { id: 'b', author: { id: 'bot1', bot: true }, embeds: [{ title: 'Something else' }] },
      botHistoryMessage('c', '1.2.3'),
    ];
    const guild = fakeGuild({ history });
    const posted = await scanPostedVersions(guild.channel, 'bot1');
    assert.deepEqual([...posted], ['1.2.3']);
  });

  test('chunking respects embed-count and char limits, preserves order', () => {
    const many = Array.from({ length: 25 }, (_, i) => entry(`1.0.${i}`));
    const chunks = chunkHistoryEntries(many);
    assert.ok(chunks.every((c) => c.length <= 10));
    assert.deepEqual(chunks.flat().map((e) => e.version), many.map((e) => e.version));
    // Near-max summaries (~1000-char descriptions): 10 of them cannot
    // fit one message's 6000-char embed budget, so they must split.
    const bigEntry = (version) => ({
      version,
      date: '2026-12-24',
      sections: Array.from({ length: 5 }, (_, s) => ({
        title: `Section ${s}`,
        items: [`${'word '.repeat(60).trim()}.`],
      })),
    });
    const big = Array.from({ length: 10 }, (_, i) => bigEntry(`2.0.${i}`));
    const bigChunks = chunkHistoryEntries(big);
    assert.ok(bigChunks.length > 1, 'large summaries split across messages');
    assert.deepEqual(bigChunks.flat().map((e) => e.version), big.map((e) => e.version));
  });

  test('paces sends with the configured delay and reports progress', async () => {
    const guild = fakeGuild();
    const sleeps = [];
    const progress = [];
    const entries = Array.from({ length: 21 }, (_, i) => entry(`1.1.${i}`));
    const result = await postAllChangelogHistory(guild, deps({
      entries,
      delayMs: 1234,
      sleep: async (ms) => { sleeps.push(ms); },
      onProgress: async (p) => { progress.push(p.postedCount); },
    }));
    assert.equal(result.status, 'posted');
    assert.equal(result.postedCount, 21);
    assert.ok(guild.sent.length >= 3, 'chunked into multiple messages');
    assert.equal(sleeps.length, guild.sent.length - 1, 'delay between messages, not after the last');
    assert.ok(sleeps.every((ms) => ms === 1234));
    assert.equal(progress[progress.length - 1], 21);
  });

  test('send failure stops partway and reports where to resume', async () => {
    const guild = fakeGuild({ failOnSend: 2 });
    const entries = Array.from({ length: 21 }, (_, i) => entry(`1.2.${i}`));
    const result = await postAllChangelogHistory(guild, deps({ entries }));
    assert.equal(result.status, 'partial');
    assert.equal(result.reason, 'send-failed');
    assert.ok(result.postedCount > 0 && result.remainingCount > 0);
    assert.equal(result.postedCount + result.remainingCount, 21);
    assert.ok(result.failedVersion);
  });

  test('no changelog channel configured: skipped, nothing sent', async () => {
    const guild = fakeGuild();
    const result = await postAllChangelogHistory(guild, deps({
      entries: [entry('1.0.0')],
      getSettings: async () => ({ changelogChannelId: '', lastChangelogVersion: '' }),
    }));
    assert.equal(result.status, 'skipped');
    assert.equal(result.reason, 'no-channel');
    assert.equal(guild.sent.length, 0);
  });

  test('unreadable history aborts instead of duplicating blind', async () => {
    const guild = fakeGuild();
    guild.channel.messages.fetch = async () => { throw new Error('Missing Access'); };
    const result = await postAllChangelogHistory(guild, deps({ entries: [entry('1.0.0')] }));
    assert.equal(result.status, 'failed');
    assert.equal(result.reason, 'history-scan-failed');
    assert.equal(guild.sent.length, 0);
  });

  test('watermark never moves backwards', async () => {
    const guild = fakeGuild();
    let recorded = null;
    await postAllChangelogHistory(guild, deps({
      entries: [entry('1.0.0')],
      getSettings: async () => ({ changelogChannelId: 'chan1', lastChangelogVersion: '9.9.9' }),
      setSettings: async (id, patch) => { recorded = patch; return { saved: true }; },
    }));
    assert.equal(recorded, null);
  });
});

describe('/changelog-refresh command definition', () => {
  test('public Manage Server command with version + all options', () => {
    const json = changelogRefresh.data.toJSON();
    assert.equal(json.name, 'changelog-refresh');
    assert.equal(json.dm_permission, false);
    assert.equal(BigInt(json.default_member_permissions), PermissionFlagsBits.ManageGuild);
    const options = Object.fromEntries(json.options.map((o) => [o.name, o]));
    assert.ok(options.version, 'version option exists');
    assert.ok(options.all, 'all option exists');
    assert.match(json.description, /all history/i);
    assert.match(options.all.description, /full changelog history/i);
  });
});
