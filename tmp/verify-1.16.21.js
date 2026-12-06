// Verify 1.16.21: per-panel ticket ping roles (multiple roles per panel).
// Focused checks, no live bot / Discord / MySQL: stub the database module,
// exercise the real helpers and setters, render the real Tickets template,
// and statically confirm the ping only fires on ticket creation.
// No live bot, no live Discord, no live MySQL, nothing written to config.json.
'use strict';

process.env.ALLOW_PLACEHOLDER_CONFIG = '1';

const assert = require('node:assert');
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed += 1;
    failures.push(name);
    console.log(`  FAIL ${name}: ${err.message}`);
  }
}

function src(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

// --- Fake database (same module object every util requires) ------------------
const db = require(path.join(root, 'src/utils/database'));
const calls = [];
db.isEnabled = () => true;
db.query = async (sql, params) => {
  calls.push({ sql, params: params || [] });
  if (/INSERT INTO ticket_panels/i.test(sql)) return { insertId: 7 };
  if (/FROM ticket_panels/i.test(sql)) {
    return [{ id: 7, guild_id: '1571439343976058970', ping_role_ids: ['111111111111111111', '222222222222222222'] }];
  }
  if (/FROM guild_settings/i.test(sql)) return [];
  if (/FROM log_channels/i.test(sql)) return [];
  return [];
};

const tickets = require(path.join(root, 'src/utils/tickets'));
const guildSettings = require(path.join(root, 'src/utils/guildSettings'));

(async () => {
  await check('package.json is 1.16.21 with a changelog entry', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.strictEqual(pkg.version, '1.16.21');
    assert.ok(src('CHANGELOG.md').includes('## [1.16.21]'), 'no 1.16.21 changelog entry');
    assert.ok(!src('CHANGELOG.md').match(/## \[1\.16\.21\][\s\S]*?ticket ping roles/i) === false);
  });

  await check('node --check passes on every edited JS file', () => {
    for (const f of ['src/utils/tickets.js', 'src/utils/guildSettings.js', 'src/utils/database.js', 'src/events/ticketInteraction.js', 'src/dashboard.js', 'dashboard/public/js/settings.js']) {
      execSync(`node --check ${f}`, { cwd: root, stdio: 'pipe' });
    }
  });

  await check('normalizePingRoleIds handles arrays, JSON strings, NULL, junk', () => {
    const n = tickets.normalizePingRoleIds;
    assert.deepStrictEqual(n(['111', '222', '111', 'abc', '', null]), ['111', '222']);
    assert.deepStrictEqual(n('["111","222"]'), ['111', '222']);
    assert.deepStrictEqual(n('not json'), []);
    assert.deepStrictEqual(n(null), []);
    assert.deepStrictEqual(n(undefined), []);
    assert.deepStrictEqual(n(''), []);
  });

  await check('resolveTicketPingRoles: panel wins, else global, else none', () => {
    const r = tickets.resolveTicketPingRoles;
    assert.deepStrictEqual(r({ ping_role_ids: ['111', '222'] }, { ticketPingRoleIds: ['333'] }), ['111', '222']);
    assert.deepStrictEqual(r({ ping_role_ids: [] }, { ticketPingRoleIds: ['333'] }), ['333']);
    assert.deepStrictEqual(r({ ping_role_ids: null }, { ticketPingRoleIds: ['333'] }), ['333']);
    assert.deepStrictEqual(r(null, { ticketPingRoleIds: ['333'] }), ['333']);
    assert.deepStrictEqual(r(null, { ticketPingRoleIds: [] }), []);
    assert.deepStrictEqual(r(null, {}), []);
    // A panel's staff role is never pinged unless explicitly configured.
    assert.deepStrictEqual(r({ ping_role_ids: [], staff_role_id: '999' }, { ticketPingRoleIds: [] }), []);
  });

  await check('guildSettings COLUMNS/values stay in sync and ping roles save as JSON', async () => {
    calls.length = 0;
    await guildSettings.setGuildSettings('1571439343976058970', { ticketPingRoleIds: ['111111111111111111', '222222222222222222'] });
    const insert = calls.find((c) => /INSERT INTO guild_settings/i.test(c.sql));
    assert.ok(insert, 'no guild_settings INSERT captured');
    // One param per column, plus the guild id — count columns from source.
    const colSrc = src('src/utils/guildSettings.js').match(/const COLUMNS = \[([\s\S]*?)\];/)[1];
    const colCount = (colSrc.match(/'[^']+'/g) || []).length;
    assert.strictEqual(insert.params.length - 1, colCount, `expected ${colCount} column params, got ${insert.params.length - 1}`);
    assert.ok(insert.params.includes('["111111111111111111","222222222222222222"]'), 'ping roles JSON not in INSERT params');
    // A fresh read with no row returns the default (empty list).
    const fresh = await guildSettings.getGuildSettings('999999999999999999');
    assert.deepStrictEqual(fresh.ticketPingRoleIds, []);
  });

  await check('createPanel stores ping_role_ids, and falls back without the column', async () => {
    calls.length = 0;
    const panel = await tickets.createPanel('1571439343976058970', {
      channelId: '100', title: 'Support', pingRoleIds: ['111111111111111111', '222222222222222222'],
    });
    assert.ok(panel && panel.id === 7, 'panel not returned');
    const insert = calls.find((c) => /INSERT INTO ticket_panels/i.test(c.sql));
    assert.ok(/ping_role_ids/.test(insert.sql), 'INSERT lacks ping_role_ids');
    assert.ok(insert.params.includes('["111111111111111111","222222222222222222"]'), 'ping roles JSON not in panel INSERT');

    // Simulate an unmigrated DB: the first INSERT throws, the legacy one runs.
    calls.length = 0;
    let first = true;
    const origQuery = db.query;
    db.query = async (sql, params) => {
      if (first && /INSERT INTO ticket_panels/i.test(sql) && /ping_role_ids/.test(sql)) {
        first = false;
        throw new Error("Unknown column 'ping_role_ids'");
      }
      return origQuery(sql, params);
    };
    const legacy = await tickets.createPanel('1571439343976058970', { channelId: '100', title: 'Support', pingRoleIds: ['111'] });
    assert.ok(legacy && legacy.id === 7, 'fallback panel not returned');
    const fallbackInsert = calls.find((c) => /INSERT INTO ticket_panels/i.test(c.sql) && !/ping_role_ids/.test(c.sql));
    assert.ok(fallbackInsert, 'no legacy fallback INSERT ran');
    db.query = origQuery;
  });

  await check('setPanelPingRoles updates the panel row', async () => {
    calls.length = 0;
    const panel = await tickets.setPanelPingRoles('1571439343976058970', 7, ['333333333333333333']);
    assert.ok(panel && panel.id === 7, 'panel not returned');
    const update = calls.find((c) => /UPDATE ticket_panels SET ping_role_ids/i.test(c.sql));
    assert.ok(update, 'no ping_role_ids UPDATE captured');
    assert.strictEqual(update.params[0], '["333333333333333333"]');
    assert.strictEqual(await tickets.setPanelPingRoles('1571439343976058970', 7, []).then((p) => p.id), 7);
  });

  await check('database self-heal lists both new columns', () => {
    const dbSrc = src('src/utils/database.js');
    assert.ok(dbSrc.includes("['guild_settings', 'ticket_ping_role_ids', 'JSON NULL']"));
    assert.ok(dbSrc.includes("['ticket_panels', 'ping_role_ids', 'JSON NULL']"));
    const schema = src('sql/schema.sql');
    assert.ok(schema.includes('ticket_ping_role_ids JSON NULL'));
    assert.ok(schema.includes('ping_role_ids JSON NULL'));
  });

  await check('buildTicketPingMentions skips deleted roles, fetches uncached ones', async () => {
    const fakeGuild = {
      roles: {
        cache: new Map([['111111111111111111', { id: '111111111111111111' }]]),
        fetch: async (id) => (id === '222222222222222222' ? { id } : null),
      },
    };
    const mentions = await tickets.buildTicketPingMentions(fakeGuild, ['111111111111111111', '222222222222222222', '333333333333333333']);
    assert.deepStrictEqual(mentions, ['<@&111111111111111111>', '<@&222222222222222222>']);
    assert.deepStrictEqual(await tickets.buildTicketPingMentions(fakeGuild, []), []);
  });

  await check('ping fires only in the ticket-create modal handler', () => {
    const handler = src('src/events/ticketInteraction.js');
    const hits = handler.match(/resolveTicketPingRoles/g) || [];
    assert.strictEqual(hits.length, 1, `resolveTicketPingRoles used ${hits.length} times`);
    const mentionHits = handler.match(/buildTicketPingMentions/g) || [];
    assert.strictEqual(mentionHits.length, 1, `buildTicketPingMentions used ${mentionHits.length} times`);
    assert.ok(!handler.includes('<@&'), 'role mention built directly in the handler');
    const createStart = handler.indexOf("isModalSubmit() && (interaction.customId === 'ticket_create_modal'");
    const closeStart = handler.indexOf("isModalSubmit() && interaction.customId === 'ticket_close_modal'");
    assert.ok(createStart !== -1 && closeStart !== -1 && createStart < closeStart, 'create/close modal branches not found in order');
    const createBlock = handler.slice(createStart, closeStart);
    assert.ok(createBlock.includes('resolveTicketPingRoles'), 'ping not in create-modal block');
    assert.ok(createBlock.includes('buildTicketPingMentions'), 'mention builder not in create-modal block');
    const rest = handler.slice(closeStart);
    assert.ok(!rest.includes('TicketPing'), 'ping code found outside the create handler');
  });

  await check('dashboard has the ping-roles route and settings/panel handlers', () => {
    const d = src('src/dashboard.js');
    assert.ok(d.includes("app.post('/api/guilds/:id/ticket-panels/:panelId/ping-roles'"), 'ping-roles route missing');
    assert.ok(d.includes("if ('ticketPingRoleIds' in body)"), 'settings handler missing');
    assert.ok(d.includes('pingRoleIds: cleanPingRoles'), 'panel-create handler missing ping roles');
    assert.ok(d.includes('pingRoleIds: normalizePingRoleIds(p.ping_role_ids)'), 'panel render normalization missing');
  });

  await check('Tickets tab renders: global picker, per-panel picker, add-panel picker', async () => {
    const ejs = require(path.join(root, 'node_modules/ejs'));
    const locals = {
      guild: { id: '1571439343976058970', name: 'Vikings Hall', icon: null },
      user: { id: '1', username: 'kitten', avatar: null },
      module: 'tickets',
      saved: false,
      settings: { ticketCategoryId: '', ticketSupportRoleId: '', ticketLogChannelId: '', ticketButtonLabel: '', ticketPingRoleIds: ['111111111111111111'] },
      channels: [{ id: '100', name: 'support', type: 0 }, { id: '200', name: 'Tickets', type: 4 }],
      roles: [
        { id: '111111111111111111', name: 'Staff' },
        { id: '222222222222222222', name: 'Mods' },
        { id: '333333333333333333', name: 'Helpers' },
      ],
      tickets: [{ id: 1, subject: 'Help', status: 'open', user_id: '5' }],
      ticketPanels: [{ id: 7, title: 'Support', category_id: '200', staff_role_id: '111111111111111111', channel_id: '100', pingRoleIds: ['222222222222222222', '333333333333333333'] }],
      ticketRatingStats: null,
      streamers: [], ticketPanelsList: [],
    };
    const html = await ejs.renderFile(path.join(root, 'dashboard/views/settings.ejs'), locals, { async: true });
    assert.ok(html.includes('name="ticketPingRoleIds"'), 'global ping-roles picker missing');
    assert.ok(html.includes('class="panel-ping-roles-form"'), 'per-panel ping-roles form missing');
    assert.ok(html.includes('data-panel-id="7"'), 'per-panel form lacks panel id');
    assert.ok(html.includes('name="pingRoleIds"'), 'add-panel ping-roles picker missing');
    // The saved global role and the panel's two roles render selected.
    const selected = (html.match(/selected/g) || []).length;
    assert.ok(selected >= 3, `expected at least 3 selected options, got ${selected}`);
    assert.ok(html.includes('Ping roles for the default panel'), 'global picker label missing');
  });

  await check('client script keeps every selected ping role on panel create', () => {
    const js = src('dashboard/public/js/settings.js');
    assert.ok(js.includes("body.pingRoleIds = fd.getAll('pingRoleIds')"), 'add-panel handler does not use getAll');
    assert.ok(js.includes("panel-ping-roles-form"), 'per-panel form handler missing');
    assert.ok(js.includes("'/ping-roles'"), 'per-panel save URL missing');
  });

  console.log(`\n${passed} passed, ${failed} failed${failures.length ? ` — FAILED: ${failures.join(', ')}` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('VERIFY CRASH:', err);
  process.exit(1);
});
