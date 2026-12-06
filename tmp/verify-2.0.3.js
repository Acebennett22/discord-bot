// Verify 2.0.3: changelog refresh (dashboard button + /changelog-refresh)
// with versions-history link button on the announcement embed.
const fs = require('fs');
const path = require('path');

let pass = 0;
let fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
}

const poster = require('../src/utils/changelogPoster');
const { loadChangelog } = require('../src/utils/changelog');
const pkg = require('../package.json');

const VERSION = '2.0.3';
const URL = 'https://dashboard.blairsvillenetworksolutions.xyz/version';

function fakeEntry(version) {
  return {
    version,
    date: '2026-12-06',
    sections: [
      { title: 'Added', items: ['**Changelog refresh** — re-post the changelog from the dashboard or Discord, with a FRESH-MARKER sentence.'] },
      { title: 'Fixed', items: ['**Refresh marker** — second bullet.'] },
    ],
  };
}
function fakeGuild({ channelId = '555', channelName = 'the-oracle-news', sendThrows = false, fetchThrows = false } = {}) {
  const sent = [];
  const channel = {
    id: channelId,
    name: channelName,
    isTextBased: () => true,
    send: async (payload) => {
      if (sendThrows) throw new Error('Missing Access');
      sent.push(payload);
      return { id: '999' };
    },
  };
  return {
    guild: {
      id: '111',
      name: 'Test Guild',
      channels: {
        fetch: async (id) => {
          if (fetchThrows) throw new Error('Unknown Channel');
          return id === channelId ? channel : null;
        },
      },
    },
    sent,
    channel,
  };
}

(async () => {
  console.log('package.json version:', pkg.version);
  check('package.json is 2.0.3', pkg.version === VERSION);
  const changelogText = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  check('CHANGELOG has a 2.0.3 entry', changelogText.includes('## [2.0.3] - 2026-12-06'));
  check('CHANGELOG 2.0.3 entry mentions only this feature', /## \[2\.0\.3\][\s\S]*?## \[2\.0\.2\]/.test(changelogText)
    && /## \[2\.0\.3\][\s\S]*?Changelog refresh/.test(changelogText));

  console.log('— embed + link button —');
  const entry = fakeEntry(VERSION);
  const msg = poster.buildChangelogMessage(entry);
  check('message has one embed', Array.isArray(msg.embeds) && msg.embeds.length === 1);
  check('embed title names the version', msg.embeds[0].title === `📣 What's new in v${VERSION}`, msg.embeds[0].title);
  check('embed description carries the fresh parsed content', String(msg.embeds[0].description || '').includes('FRESH-MARKER'));
  check('message has one action row', Array.isArray(msg.components) && msg.components.length === 1 && msg.components[0].type === 1);
  const btn = msg.components[0].components[0];
  check('link button is a Link button (style 5)', btn && btn.type === 2 && btn.style === 5, JSON.stringify(btn));
  check('link button URL is the versions-history page', btn && btn.url === URL, btn && btn.url);
  check('link button label is "View version history"', btn && btn.label === 'View version history');
  check('link button has no custom_id', btn && !('custom_id' in btn));
  check('VERSION_HISTORY_URL export matches', poster.VERSION_HISTORY_URL === URL);
  check('footer still mentions the /version page', String(msg.embeds[0].footer?.text || '').includes('/version page'));

  console.log('— refreshChangelogForGuild (bot-side refresh) —');
  {
    const { guild, sent } = fakeGuild();
    const setCalls = [];
    const res = await poster.refreshChangelogForGuild(guild, {
      version: VERSION,
      entries: [entry],
      getSettings: async () => ({ changelogChannelId: '555', lastChangelogVersion: '2.0.0' }),
      setSettings: async (id, patch) => { setCalls.push([id, patch]); return { saved: true }; },
    });
    check('refresh posts when a channel is set (even though an older version was posted)', res.status === 'posted', JSON.stringify(res));
    check('refresh sends exactly one message', sent.length === 1);
    check('refreshed post carries the fresh parsed text', String(sent[0].embeds[0].description || '').includes('FRESH-MARKER'));
    check('refreshed post carries the link button', sent[0].components[0].components[0].url === URL);
    check('refresh records the new posted version', setCalls.length === 1 && setCalls[0][1].lastChangelogVersion === VERSION, JSON.stringify(setCalls));
    check('refresh result names the channel', res.channelId === '555' && res.channelName === 'the-oracle-news');
  }
  {
    const { guild, sent } = fakeGuild();
    const setCalls = [];
    const res = await poster.refreshChangelogForGuild(guild, {
      version: VERSION,
      entries: [entry],
      getSettings: async () => ({ changelogChannelId: '', lastChangelogVersion: '' }),
      setSettings: async (id, patch) => { setCalls.push([id, patch]); return { saved: true }; },
    });
    check('refresh with no channel refuses without posting', res.status === 'skipped' && res.reason === 'no-channel', JSON.stringify(res));
    check('refresh with no channel sends nothing', sent.length === 0);
    check('refresh with no channel records nothing', setCalls.length === 0);
  }
  {
    const { guild } = fakeGuild();
    const res = await poster.refreshChangelogForGuild(guild, { version: VERSION, entries: [fakeEntry('2.0.2')] });
    check('refresh with no entry for the running version fails cleanly', res.status === 'failed' && res.reason === 'no-entry', JSON.stringify(res));
  }
  {
    const { guild, sent } = fakeGuild({ fetchThrows: true });
    const setCalls = [];
    const res = await poster.refreshChangelogForGuild(guild, {
      version: VERSION,
      entries: [entry],
      getSettings: async () => ({ changelogChannelId: '555', lastChangelogVersion: '' }),
      setSettings: async (id, patch) => { setCalls.push([id, patch]); return { saved: true }; },
    }).catch(() => null);
    check('refresh with a deleted channel skips without posting', res && res.status === 'skipped' && res.reason === 'channel-missing', JSON.stringify(res));
    check('refresh with a deleted channel sends nothing', sent.length === 0);
    check('refresh with a deleted channel records nothing', setCalls.length === 0);
  }
  {
    const { guild, sent } = fakeGuild({ sendThrows: true });
    const setCalls = [];
    const res = await poster.refreshChangelogForGuild(guild, {
      version: VERSION,
      entries: [entry],
      getSettings: async () => ({ changelogChannelId: '555', lastChangelogVersion: '' }),
      setSettings: async (id, patch) => { setCalls.push([id, patch]); return { saved: true }; },
    });
    check('refresh with a failed send reports failed', res.status === 'failed' && res.reason === 'send-failed', JSON.stringify(res));
    check('refresh with a failed send records nothing', setCalls.length === 0);
  }
  {
    // Startup post still skips when up-to-date, and still posts (with the
    // link button) when the version is new.
    const { guild, sent } = fakeGuild();
    const res = await poster.postChangelogForGuild(guild, entry, {
      getSettings: async () => ({ changelogChannelId: '555', lastChangelogVersion: VERSION }),
      setSettings: async () => ({ saved: true }),
    });
    check('startup post skips when already up-to-date', res.status === 'skipped' && res.reason === 'up-to-date', JSON.stringify(res));
    check('startup skip sends nothing', sent.length === 0);
    const res2 = await poster.postChangelogForGuild(guild, entry, {
      getSettings: async () => ({ changelogChannelId: '555', lastChangelogVersion: '2.0.2' }),
      setSettings: async () => ({ saved: true }),
    });
    check('startup post sends when the version is new', res2.status === 'posted', JSON.stringify(res2));
    check('startup post now includes the link button', sent.length === 1 && sent[0].components[0].components[0].url === URL);
  }

  console.log('— /changelog-refresh command —');
  const cmd = require('../src/commands/changelog/changelog-refresh.js');
  const cmdJson = cmd.data.toJSON();
  check('command is named changelog-refresh', cmdJson.name === 'changelog-refresh');
  check('command is guild-only (dm_permission false)', cmdJson.dm_permission === false);
  check('command defaults to Manage Guild (32)', String(cmdJson.default_member_permissions) === '32', String(cmdJson.default_member_permissions));
  {
    const replies = [];
    const interaction = {
      guild: { id: '111', name: 'Test Guild' },
      memberPermissions: { has: () => false },
      reply: async (p) => { replies.push(p); return {}; },
    };
    await cmd.execute(interaction);
    const e = replies[0]?.embeds?.[0]?.toJSON?.() || replies[0]?.embeds?.[0] || {};
    check('command denies a non-admin member ephemerally', replies.length === 1 && replies[0].flags === 64
      && String(e.title || '').toLowerCase().includes('not allowed'), JSON.stringify(replies[0]?.embeds?.[0]));
  }
  {
    // Admin path with the real (offline) settings store: no channel is
    // configured, so the command must report that and post nothing.
    const replies = [];
    const interaction = {
      guild: { id: '111', name: 'Test Guild', channels: { fetch: async () => { throw new Error('must not be called'); } } },
      memberPermissions: { has: () => true },
      reply: async (p) => { replies.push(p); return {}; },
    };
    await cmd.execute(interaction);
    const e = replies[0]?.embeds?.[0]?.toJSON?.() || {};
    check('command with no channel configured replies with the no-channel error', replies.length === 1
      && String(e.title || '').toLowerCase().includes('no changelog channel'), JSON.stringify(e));
  }

  console.log('— dashboard re-post route + button —');
  const dashboardSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard.js'), 'utf8');
  const routeLine = dashboardSrc.split('\n').find((l) => l.includes("app.post('/api/guilds/:id/changelog/repost'"));
  check('dashboard re-post route exists', !!routeLine);
  check('dashboard re-post route is staff-gated (requireAuth + requireGuildAccess)', !!routeLine && routeLine.includes('requireAuth') && routeLine.includes('requireGuildAccess'), routeLine);
  check('dashboard route uses the shared buildChangelogMessage', dashboardSrc.includes('buildChangelogMessage(entry)'));
  check('dashboard route records lastChangelogVersion after posting', dashboardSrc.includes("setGuildSettings(guildId, { lastChangelogVersion: version })"));
  check('dashboard route audits the re-post', dashboardSrc.includes("'changelog.repost'"));
  const ejs = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'views', 'settings.ejs'), 'utf8');
  check('Log Channels tab has the Re-post changelog button', ejs.includes('id="changelog-repost-btn"') && ejs.includes('Re-post changelog'));
  check('re-post button is type=button (cannot submit the save form)', /id="changelog-repost-btn"[^>]*type="button"|type="button"[^>]*id="changelog-repost-btn"/.test(ejs));
  check('Log Channels tab has a re-post result line', ejs.includes('id="changelog-repost-result"'));
  const settingsJs = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'public', 'js', 'settings.js'), 'utf8');
  check('settings.js wires the re-post button to the route', settingsJs.includes("api('/changelog/repost')") && settingsJs.includes("getElementById('changelog-repost-btn')"));

  console.log('— consolidation —');
  const { buildConsolidated } = require('../src/handlers/consolidate');
  const built = buildConsolidated();
  check('changelog-refresh is a top-level command', built.topLevel.some((c) => c.data.name === 'changelog-refresh'));
  check('top-level count is 42', built.topLevel.length === 42, String(built.topLevel.length));
  check('flat count is 273', built.flatCount === 273, String(built.flatCount));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error('VERIFY CRASH:', err); process.exit(1); });
