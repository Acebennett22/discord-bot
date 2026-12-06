// Verify 2.0.4: changelog poster backfills missed versions on startup;
// /changelog-refresh takes an optional version and never moves the
// watermark backwards.
const fs = require('fs');
const path = require('path');

let pass = 0;
let fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
}

const poster = require('../src/utils/changelogPoster');
const pkg = require('../package.json');

const VERSION = '2.0.4';

function fakeEntry(version) {
  return {
    version,
    date: '2026-12-06',
    sections: [
      { title: 'Fixed', items: [`**Backfill marker ${version}** — the v${version} entry, first sentence here.`] },
    ],
  };
}

// Entries in file order (newest first), as loadChangelog returns them.
const ENTRIES = ['2.0.4', '2.0.3', '2.0.2', '2.0.1', '2.0.0'].map(fakeEntry);

function fakeGuild({ sendThrowsOn = null } = {}) {
  const sent = [];
  const channel = {
    id: '555',
    name: 'the-oracle-news',
    isTextBased: () => true,
    send: async (payload) => {
      const title = payload?.embeds?.[0]?.title || '';
      if (sendThrowsOn && title.includes(sendThrowsOn)) throw new Error('Missing Access');
      sent.push(payload);
      return { id: '999' };
    },
  };
  return {
    guild: {
      id: '111',
      name: 'Test Guild',
      channels: { fetch: async (id) => (id === '555' ? channel : null) },
    },
    sent,
    channel,
  };
}

// In-memory guild_settings stand-in.
function fakeStore(initialLast) {
  const store = { lastChangelogVersion: initialLast ?? null, changelogChannelId: '555' };
  const setCalls = [];
  return {
    store,
    setCalls,
    getSettings: async () => ({ ...store }),
    setSettings: async (id, patch) => { Object.assign(store, patch); setCalls.push([id, patch]); return { saved: true }; },
  };
}

function titles(sent) {
  return sent.map((p) => p?.embeds?.[0]?.title || '');
}

(async () => {
  console.log('package.json version:', pkg.version);
  check('package.json is 2.0.4', pkg.version === VERSION);
  const changelogText = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  check('CHANGELOG has a 2.0.4 entry', changelogText.includes('## [2.0.4] - 2026-12-06'));
  check('CHANGELOG 2.0.4 entry mentions only this fix', /## \[2\.0\.4\][\s\S]*?## \[2\.0\.3\]/.test(changelogText)
    && /## \[2\.0\.4\][\s\S]*?backfill/.test(changelogText)
    && /## \[2\.0\.4\][\s\S]*?changelog-refresh/.test(changelogText));

  console.log('— compareVersions / missedVersionsBetween —');
  check('compareVersions orders 2.0.1 < 2.0.2 < 2.0.3', poster.compareVersions('2.0.1', '2.0.2') < 0 && poster.compareVersions('2.0.3', '2.0.2') > 0);
  check('compareVersions equal versions are 0', poster.compareVersions('2.0.3', '2.0.3') === 0);
  check('compareVersions handles 1.17.1 < 2.0.0', poster.compareVersions('1.17.1', '2.0.0') < 0);
  {
    const missed = poster.missedVersionsBetween('2.0.1', '2.0.3', ENTRIES).map((e) => e.version);
    check('missed between 2.0.1 and 2.0.3 is just [2.0.2]', JSON.stringify(missed) === JSON.stringify(['2.0.2']), JSON.stringify(missed));
    const missed2 = poster.missedVersionsBetween('2.0.0', '2.0.4', ENTRIES).map((e) => e.version);
    check('missed between 2.0.0 and 2.0.4 is [2.0.1, 2.0.2, 2.0.3] oldest first', JSON.stringify(missed2) === JSON.stringify(['2.0.1', '2.0.2', '2.0.3']), JSON.stringify(missed2));
    const missed3 = poster.missedVersionsBetween('2.0.3', '2.0.3', ENTRIES);
    check('missed between equal versions is empty', missed3.length === 0);
    const missed4 = poster.missedVersionsBetween('2.0.1', '2.0.3', [fakeEntry('2.0.3'), fakeEntry('2.0.1')]).map((e) => e.version);
    check('a version with no entry is skipped (no 2.0.2 in list)', JSON.stringify(missed4) === JSON.stringify([]), JSON.stringify(missed4));
  }

  console.log('— startup backfill —');
  {
    // The reported live case: 2.0.2 + 2.0.3 deployed in one restart, last
    // posted was 2.0.1.
    const { guild, sent } = fakeGuild();
    const store = fakeStore('2.0.1');
    const client = { guilds: { cache: new Map([['111', guild]]) } };
    const res = await poster.postChangelogsOnStartup(client, {
      version: '2.0.3',
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('backfill posts 2 announcements for last=2.0.1, current=2.0.3', res.posted === 2, JSON.stringify(res));
    check('backfill posts oldest first (2.0.2 then 2.0.3)', JSON.stringify(titles(sent)) === JSON.stringify(["📣 What's new in v2.0.2", "📣 What's new in v2.0.3"]), JSON.stringify(titles(sent)));
    check('backfill records the current version afterwards', store.store.lastChangelogVersion === '2.0.3', JSON.stringify(store.store));
    check('backfilled posts carry the versions-history link button', sent.every((p) => p.components[0].components[0].url === poster.VERSION_HISTORY_URL));
  }
  {
    const { guild, sent } = fakeGuild();
    const store = fakeStore(null);
    const client = { guilds: { cache: new Map([['111', guild]]) } };
    const res = await poster.postChangelogsOnStartup(client, {
      version: '2.0.3',
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('never-posted guild gets only the current version (no whole-history backfill)', res.posted === 1 && titles(sent).length === 1 && titles(sent)[0].includes('v2.0.3'), JSON.stringify(titles(sent)));
    check('never-posted guild records the current version', store.store.lastChangelogVersion === '2.0.3');
  }
  {
    const { guild, sent } = fakeGuild();
    const store = fakeStore('2.0.3');
    const client = { guilds: { cache: new Map([['111', guild]]) } };
    const res = await poster.postChangelogsOnStartup(client, {
      version: '2.0.3',
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('up-to-date guild posts nothing', res.posted === 0 && sent.length === 0, JSON.stringify(res));
  }
  {
    // A version with no entry is skipped: last=2.0.0, entries lack 2.0.1.
    const { guild, sent } = fakeGuild();
    const store = fakeStore('2.0.0');
    const client = { guilds: { cache: new Map([['111', guild]]) } };
    const res = await poster.postChangelogsOnStartup(client, {
      version: '2.0.3',
      entries: [fakeEntry('2.0.3'), fakeEntry('2.0.2'), fakeEntry('2.0.0')],
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('backfill skips a version with no entry', res.posted === 2 && JSON.stringify(titles(sent)) === JSON.stringify(["📣 What's new in v2.0.2", "📣 What's new in v2.0.3"]), JSON.stringify(titles(sent)));
  }
  {
    // Failure mid-sequence: 2.0.2 posts, 2.0.3 fails — watermark stays at
    // 2.0.2 so the next startup retries 2.0.3 instead of skipping it.
    const { guild, sent } = fakeGuild({ sendThrowsOn: 'v2.0.3' });
    const store = fakeStore('2.0.1');
    const client = { guilds: { cache: new Map([['111', guild]]) } };
    const res = await poster.postChangelogsOnStartup(client, {
      version: '2.0.3',
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('mid-sequence failure stops the sequence', res.failed === 1 && sent.length === 1, JSON.stringify(res));
    check('mid-sequence failure leaves the watermark at the last posted version', store.store.lastChangelogVersion === '2.0.2', JSON.stringify(store.store));
    check('mid-sequence failure posted only 2.0.2', titles(sent)[0].includes('v2.0.2'), JSON.stringify(titles(sent)));
  }

  console.log('— refreshChangelogForGuild with a version —');
  {
    // The owner's live recovery: 2.0.2 was skipped, watermark is 2.0.3.
    const { guild, sent } = fakeGuild();
    const store = fakeStore('2.0.3');
    const res = await poster.refreshChangelogForGuild(guild, {
      version: '2.0.2',
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('refresh with version 2.0.2 posts the 2.0.2 entry', res.status === 'posted' && res.version === '2.0.2' && sent.length === 1 && titles(sent)[0].includes('v2.0.2'), JSON.stringify(res));
    check('refresh with an old version does not move the watermark backwards', store.store.lastChangelogVersion === '2.0.3' && store.setCalls.length === 0, JSON.stringify(store.store));
  }
  {
    const { guild, sent } = fakeGuild();
    const store = fakeStore('2.0.1');
    const res = await poster.refreshChangelogForGuild(guild, {
      version: '9.9.9',
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('refresh with a nonexistent version errors without posting', res.status === 'failed' && res.reason === 'no-entry' && sent.length === 0, JSON.stringify(res));
  }
  {
    // No version given: current behavior (current version, watermark moves
    // forward when it is newer).
    const { guild, sent } = fakeGuild();
    const store = fakeStore('2.0.3');
    const res = await poster.refreshChangelogForGuild(guild, {
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('refresh with no version posts the current version (2.0.4)', res.status === 'posted' && res.version === '2.0.4' && sent.length === 1 && titles(sent)[0].includes('v2.0.4'), JSON.stringify(res));
    check('refresh with no version records the current version', store.store.lastChangelogVersion === '2.0.4', JSON.stringify(store.store));
  }
  {
    // Refreshing an old version when nothing was ever posted records it
    // (it is still newer than nothing), so the next startup backfills
    // forward from it instead of re-posting the whole history.
    const { guild, sent } = fakeGuild();
    const store = fakeStore(null);
    const res = await poster.refreshChangelogForGuild(guild, {
      version: '2.0.2',
      entries: ENTRIES,
      getSettings: store.getSettings,
      setSettings: store.setSettings,
    });
    check('refresh with an old version and no watermark records it', res.status === 'posted' && store.store.lastChangelogVersion === '2.0.2', JSON.stringify(store.store));
    check('refresh with an old version and no watermark still posts it', sent.length === 1);
  }

  console.log('— /changelog-refresh command —');
  const cmd = require('../src/commands/changelog/changelog-refresh.js');
  const cmdJson = cmd.data.toJSON();
  check('command is named changelog-refresh', cmdJson.name === 'changelog-refresh');
  check('command is guild-only (dm_permission false)', cmdJson.dm_permission === false);
  check('command defaults to Manage Guild (32)', String(cmdJson.default_member_permissions) === '32', String(cmdJson.default_member_permissions));
  {
    const versionOpt = (cmdJson.options || []).find((o) => o.name === 'version');
    check('command has an optional version string option', !!versionOpt && versionOpt.type === 3 && versionOpt.required === false, JSON.stringify(versionOpt));
  }
  {
    // Unknown version via the command: ephemeral no-entry error, nothing posted.
    const replies = [];
    const interaction = {
      guild: { id: '111', name: 'Test Guild' },
      memberPermissions: { has: () => true },
      options: { getString: (name) => (name === 'version' ? '9.9.9' : null) },
      reply: async (p) => { replies.push(p); return {}; },
    };
    await cmd.execute(interaction);
    const e = replies[0]?.embeds?.[0]?.toJSON?.() || {};
    check('command with an unknown version replies ephemerally with the no-entry error', replies.length === 1 && replies[0].flags === 64
      && String(e.title || '').toLowerCase().includes('no changelog entry'), JSON.stringify(e));
  }

  console.log('— dashboard re-post route unchanged (current version only) —');
  const dashboardSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard.js'), 'utf8');
  check('dashboard re-post route still posts the running version', dashboardSrc.includes("const version = require('../package.json').version;") && dashboardSrc.includes("app.post('/api/guilds/:id/changelog/repost'"));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
