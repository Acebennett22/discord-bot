// Verify script for 2.0.0 JSON cluster + races (H-01, H-18, H-22, M-11, L-20).
// No live DB / Discord: the database + economy + config modules are stubbed
// in the require cache before the real modules load, and each normalized
// read path is fed already-parsed values AND JSON strings AND nulls.
// Run: NODE_PATH=~/workspace/discord-bot/node_modules node tmp/verify-2.0.0-json.js
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); console.log(`  PASS ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}: ${e.message}`); fail++; }
}
async function checkAsync(name, fn) {
  try { await fn(); console.log(`  PASS ${name}`); pass++; }
  catch (e) { console.log(`  FAIL ${name}: ${e.message}`); fail++; }
}

// --- Stub the DB / config / economy modules in the require cache -----------
const dbPath = path.join(ROOT, 'src/utils/database');
const configPath = path.join(ROOT, 'src/utils/config');
const economyPath = path.join(ROOT, 'src/utils/economy');
const dbStub = {
  isEnabled: () => true,
  query: async () => { throw new Error('db.query stub not set for this test'); },
  queryDetailed: async () => ({ error: null }),
};
const economyStub = {
  getBalance: async () => ({ balance: 10000 }),
  addCoins: async () => true,
  getOrCreateUser: async () => ({}),
};
function stubModule(p, exportsObj) {
  require.cache[require.resolve(p)] = { id: p, filename: p, loaded: true, exports: exportsObj };
}
stubModule(dbPath, dbStub);
stubModule(configPath, { gameServers: { custom: [] }, economy: { crates: {} } });
stubModule(economyPath, economyStub);
let addCoinsCalls = 0;
economyStub.addCoins = async () => { addCoinsCalls++; return true; };

const { parseJsonArray, parseJsonObject, parseJsonColumn } = require(path.join(ROOT, 'src/utils/jsonColumns'));
const polls = require(path.join(ROOT, 'src/utils/polls'));

(async () => {
  console.log('== 1. Shared helper (jsonColumns) ==');
  check('parseJsonArray: parsed array survives', () => assert.deepStrictEqual(parseJsonArray(['a', 'b']), ['a', 'b']));
  check('parseJsonArray: JSON string parses', () => assert.deepStrictEqual(parseJsonArray('["a","b"]'), ['a', 'b']));
  check('parseJsonArray: null -> fallback', () => assert.deepStrictEqual(parseJsonArray(null), []));
  check('parseJsonArray: garbage string -> fallback', () => assert.deepStrictEqual(parseJsonArray('nope'), []));
  check('parseJsonArray: non-array JSON -> fallback', () => assert.deepStrictEqual(parseJsonArray('{"x":1}'), []));
  check('parseJsonObject: parsed object survives', () => assert.deepStrictEqual(parseJsonObject({ a: 1 }), { a: 1 }));
  check('parseJsonObject: JSON string parses', () => assert.deepStrictEqual(parseJsonObject('{"a":1}'), { a: 1 }));
  check('parseJsonObject: null -> fallback', () => assert.deepStrictEqual(parseJsonObject(null), {}));
  check('parseJsonObject: array value -> fallback', () => assert.deepStrictEqual(parseJsonObject([1, 2]), {}));
  check('parseJsonColumn: parsed object survives', () => assert.deepStrictEqual(parseJsonColumn({ a: 1 }), { a: 1 }));
  check('polls.js re-exports the shared helpers', () => {
    assert.strictEqual(polls.parseJsonArray, parseJsonArray);
    assert.strictEqual(polls.parseJsonObject, parseJsonObject);
  });

  console.log('== 2. H-01 read paths: parsed value / string / null ==');
  // automod.getSettings (banned_words / exempt_roles / exempt_channels)
  const automod = require(path.join(ROOT, 'src/utils/automod'));
  await checkAsync('automod: parsed arrays + string + null survive', async () => {
    dbStub.query = async () => [{ enabled: 1, spam_max_messages: 5, spam_window_seconds: 5, spam_action: 'delete_warn', spam_timeout_minutes: 10, banned_words: ['bad', 'worse'], block_links: 0, block_invites: 1, exempt_roles: '["r1"]', exempt_channels: null, log_channel_id: '' }];
    const s = await automod.getSettings('g1');
    assert.deepStrictEqual(s.bannedWords, ['bad', 'worse']);
    assert.deepStrictEqual(s.exemptRoles, ['r1']);
    assert.deepStrictEqual(s.exemptChannels, []);
  });

  // guildSettings.getGuildSettings (4 fixed sites)
  const guildSettings = require(path.join(ROOT, 'src/utils/guildSettings'));
  await checkAsync('guildSettings: object/array/string/null survive', async () => {
    dbStub.query = async () => [{ server_stats_channels: { members: 'c1' }, level_roles: '{"5":"r5"}', media_channels: ['m1'], streak_milestone_bonuses: null }];
    guildSettings.invalidate('g1');
    const s = await guildSettings.getGuildSettings('g1');
    assert.deepStrictEqual(s.serverStatsChannels, { members: 'c1' });
    assert.deepStrictEqual(s.levelRoles, { '5': 'r5' });
    assert.deepStrictEqual(s.mediaChannels, ['m1']);
    assert.deepStrictEqual(s.streakMilestoneBonuses, { '7': 'Common Crate', '30': 'Rare Crate', '100': 'Legendary Crate' });
  });

  // lottery.getUserTicket (dup check)
  const lottery = require(path.join(ROOT, 'src/utils/lottery'));
  await checkAsync('lottery.getUserTicket: parsed / string / null', async () => {
    dbStub.query = async () => [{ numbers: [1, 2, 3] }];
    assert.deepStrictEqual(await lottery.getUserTicket('g1', 'u1', '2026-11-30'), [1, 2, 3]);
    dbStub.query = async () => [{ numbers: '[4,5,6]' }];
    assert.deepStrictEqual(await lottery.getUserTicket('g1', 'u1', '2026-11-30'), [4, 5, 6]);
    dbStub.query = async () => [{ numbers: null }];
    assert.strictEqual(await lottery.getUserTicket('g1', 'u1', '2026-11-30'), null);
  });
  check('lottery.matchCount uses parsed numbers', () => assert.strictEqual(lottery.matchCount([1, 2, 3], [2, 3, 9]), 2));

  // inventory.rollCrateContents
  const inventory = require(path.join(ROOT, 'src/utils/inventory'));
  check('inventory.rollCrateContents: parsed + string + null', () => {
    const parsed = inventory.rollCrateContents({ crate_contents: [{ kind: 'coins', min: 1, max: 5, weight: 1 }] });
    assert.ok(parsed && parsed.kind === 'coins');
    const fromString = inventory.rollCrateContents({ crate_contents: '[{"kind":"coins","min":1,"max":5,"weight":1}]' });
    assert.ok(fromString && fromString.kind === 'coins');
    assert.strictEqual(inventory.rollCrateContents({ crate_contents: null }), null);
    assert.strictEqual(inventory.rollCrateContents({}), null);
  });

  // applications getForm / listForms / getApplication
  const applications = require(path.join(ROOT, 'src/utils/applications'));
  await checkAsync('applications: questions/answers parsed + string + null', async () => {
    dbStub.query = async () => [{ id: 1, questions: ['Q1', 'Q2'] }];
    assert.deepStrictEqual((await applications.getForm(1, 'g1')).questions, ['Q1', 'Q2']);
    dbStub.query = async () => [{ id: 1, questions: '["Q3"]' }];
    assert.deepStrictEqual((await applications.getForm(1, 'g1')).questions, ['Q3']);
    dbStub.query = async () => [{ id: 1, questions: null }];
    assert.deepStrictEqual((await applications.getForm(1, 'g1')).questions, []);
    dbStub.query = async () => [{ id: 1, questions: ['Q1'] }, { id: 2, questions: '["Q2"]' }];
    assert.deepStrictEqual((await applications.listForms('g1')).map((f) => f.questions), [['Q1'], ['Q2']]);
    dbStub.query = async () => [{ id: 9, answers: { 0: 'A1' } }]; // wrong shape -> []
    assert.deepStrictEqual((await applications.getApplication(9, 'g1')).answers, []);
    dbStub.query = async () => [{ id: 9, answers: ['A1', 'A2'] }];
    assert.deepStrictEqual((await applications.getApplication(9, 'g1')).answers, ['A1', 'A2']);
  });

  // customEmbeds getEmbed / getEmbedByMessage
  const customEmbeds = require(path.join(ROOT, 'src/utils/customEmbeds'));
  await checkAsync('customEmbeds: embed_json parsed + string + null', async () => {
    dbStub.query = async () => [{ id: 1, embed_json: { title: 'Hi' } }];
    assert.deepStrictEqual((await customEmbeds.getEmbed(1, 'g1')).data, { title: 'Hi' });
    dbStub.query = async () => [{ id: 1, embed_json: '{"title":"Yo"}' }];
    assert.deepStrictEqual((await customEmbeds.getEmbedByMessage('g1', 'm1')).data, { title: 'Yo' });
    dbStub.query = async () => [{ id: 1, embed_json: null }];
    assert.deepStrictEqual((await customEmbeds.getEmbed(1, 'g1')).data, {});
  });

  // gameServers.dbServers + mcWidgets extra (mcWidgets tested via gameServers path)
  const gameServers = require(path.join(ROOT, 'src/utils/gameServers'));
  await checkAsync('gameServers.dbServers: extra parsed + string + null (was unguarded throw)', async () => {
    dbStub.query = async () => [
      { id: 1, guild_id: 'g1', name: 'A', provider: 'manual', host: 'h', port: 1, extra: { foo: 'bar' }, notify_channel_id: null },
      { id: 2, guild_id: 'g1', name: 'B', provider: 'manual', host: 'h', port: 1, extra: '{"x":1}', notify_channel_id: null },
      { id: 3, guild_id: 'g1', name: 'C', provider: 'manual', host: 'h', port: 1, extra: null, notify_channel_id: null },
    ];
    const servers = await gameServers.dbServers('g1');
    assert.deepStrictEqual(servers.map((s) => s.extra), [{ foo: 'bar' }, { x: 1 }, {}]);
  });

  // wordle.getOrCreateGame (guesses accumulate)
  const wordle = require(path.join(ROOT, 'src/utils/wordle'));
  await checkAsync('wordle: guesses parsed + string + null survive load', async () => {
    dbStub.query = async (sql) => {
      if (sql.includes('FROM wordle_games') && sql.includes('SELECT')) return [{ guild_id: 'g1', user_id: 'u1', date: '2026-12-06', word: 'crane', guesses: ['slate', 'crane'], won: 0, attempts: 2, streak: 0 }];
      return [];
    };
    const g = await wordle.getOrCreateGame('g1', 'u1', new Date('2026-12-06T12:00:00Z'));
    assert.deepStrictEqual(g.guesses, ['slate', 'crane']);
    dbStub.query = async (sql) => {
      if (sql.includes('SELECT')) return [{ guild_id: 'g1', user_id: 'u1', date: '2026-12-06', word: 'crane', guesses: '["slate"]', won: 0, attempts: 1, streak: 0 }];
      return [];
    };
    assert.deepStrictEqual((await wordle.getOrCreateGame('g1', 'u1', new Date('2026-12-06T12:00:00Z'))).guesses, ['slate']);
    dbStub.query = async (sql) => {
      if (sql.includes('SELECT')) return [{ guild_id: 'g1', user_id: 'u1', date: '2026-12-06', word: 'crane', guesses: null, won: 0, attempts: 0, streak: 0 }];
      return [];
    };
    assert.deepStrictEqual((await wordle.getOrCreateGame('g1', 'u1', new Date('2026-12-06T12:00:00Z'))).guesses, []);
  });

  // musicPlaylists.parseTracks
  const musicPlaylists = require(path.join(ROOT, 'src/utils/musicPlaylists'));
  check('musicPlaylists.parseTracks: parsed + string + null', () => {
    assert.strictEqual(musicPlaylists.parseTracks({ tracks: [{ title: 'a' }, { title: 'b' }] }).length, 2);
    assert.strictEqual(musicPlaylists.parseTracks({ tracks: '[{"title":"a"}]' }).length, 1);
    assert.deepStrictEqual(musicPlaylists.parseTracks({ tracks: null }), []);
  });

  // formatErrorContext (L-20 / error.js)
  const { formatErrorContext } = require(path.join(ROOT, 'src/utils/formatErrorContext'));
  check('formatErrorContext: parsed object pretty-prints (was dropped)', () => {
    const out = formatErrorContext({ guildId: 'g1', reason: 'x' });
    assert.ok(out.includes('"guildId": "g1"'));
    assert.ok(formatErrorContext('{"a":1}').includes('"a": 1'));
    assert.strictEqual(formatErrorContext(null), null);
  });
  check('error.js uses formatErrorContext, no bare JSON.parse on context', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/commands/staff/error.js'), 'utf8');
    assert.ok(src.includes("require('../../utils/formatErrorContext')"));
    assert.ok(src.includes('formatErrorContext(r.context)'));
    assert.ok(!src.includes('JSON.parse(r.context)'));
  });

  // schedule-list / embed.js preview paths use the helper now
  check('schedule-list.js + embed.js use parseJsonObject (no bare JSON.parse on embed_json)', () => {
    for (const f of ['src/commands/utility/schedule-list.js', 'src/commands/utility/embed.js']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.ok(src.includes('parseJsonObject'), f);
      assert.ok(!src.includes('JSON.parse(r.embed_json)'), f);
    }
    assert.strictEqual(parseJsonObject({ title: 'T' }).title, 'T');
    assert.strictEqual(parseJsonObject('{"title":"S"}').title, 'S');
    assert.strictEqual(parseJsonObject(null).title, undefined);
  });

  // autorole sticky restore (GuildMemberAdd) with parsed roles
  const autorole = require(path.join(ROOT, 'src/events/autorole'));
  await checkAsync('autorole: sticky roles restored from parsed array', async () => {
    dbStub.query = async (sql) => {
      if (sql.includes('FROM premium_settings') || sql.includes('premium')) return [{ sticky_roles_enabled: 1, autorole_id: null }];
      if (sql.includes('FROM sticky_roles')) return [{ roles: ['r1', 'r2'] }];
      if (sql.startsWith('DELETE')) return { affectedRows: 1 };
      return [];
    };
    const added = [];
    const roleCache = new Map([['r1', { id: 'r1', position: 1 }], ['r2', { id: 'r2', position: 2 }]]);
    const member = {
      id: 'u1',
      guild: {
        id: 'g1',
        roles: { cache: roleCache },
        members: { me: { roles: { highest: { position: 10 } } } },
      },
      roles: { cache: new Map(), add: async (ids) => { added.push(...ids); } },
    };
    await autorole[0].execute(member);
    assert.deepStrictEqual(added.sort(), ['r1', 'r2']);
  });

  console.log('== 3. H-22 daily-trivia race (two concurrent first-correct claims) ==');
  const dailyTrivia = require(path.join(ROOT, 'src/utils/dailyTrivia'));
  await checkAsync('only one of two concurrent correct answers pays', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const row = { guild_id: 'g1', date: today, question: 'Q?', answer: 'Yes', options_json: ['Yes', 'No'], message_id: 'm1', channel_id: 'c1', winner_id: null };
    let scoreInserts = 0;
    addCoinsCalls = 0;
    dbStub.query = async (sql, params) => {
      if (sql.includes('FROM trivia_daily')) { await new Promise((r) => setImmediate(r)); return [{ ...row }]; }
      if (sql.includes('UPDATE trivia_daily SET winner_id')) {
        if (row.winner_id !== null) return { affectedRows: 0 };
        row.winner_id = params[0];
        return { affectedRows: 1 };
      }
      if (sql.includes('INTO trivia_scores')) { scoreInserts++; return { affectedRows: 1 }; }
      return {};
    };
    const interactionFor = (userId) => ({
      user: { id: userId },
      guild: { channels: { cache: new Map(), fetch: async () => null } },
    });
    const [a, b] = await Promise.all([
      dailyTrivia.answerDaily(interactionFor('uA'), 'g1', today, 0),
      dailyTrivia.answerDaily(interactionFor('uB'), 'g1', today, 0),
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepStrictEqual(statuses, ['correct', 'won']);
    assert.strictEqual(addCoinsCalls, 1, `addCoins called ${addCoinsCalls}x`);
    assert.strictEqual(scoreInserts, 1, `trivia_scores inserts: ${scoreInserts}`);
    assert.ok(['uA', 'uB'].includes(row.winner_id));
  });

  console.log('== 4. H-18 ticket ping-roles form (3 selected roles) ==');
  check('old generic formToJSON collapses a multi-select to the last role', () => {
    const fd = new FormData();
    fd.append('ticketPingRoleIds', ''); fd.append('ticketPingRoleIds', 'r1');
    fd.append('ticketPingRoleIds', 'r2'); fd.append('ticketPingRoleIds', 'r3');
    const data = {};
    fd.forEach((v, k) => { data[k] = v; }); // app.js formToJSON, lines 77-89
    assert.strictEqual(data.ticketPingRoleIds, 'r3');
  });
  check('dedicated handler (getAll) keeps all 3 roles; server array path keeps them', () => {
    const fd = new FormData();
    fd.append('ticketPingRoleIds', ''); fd.append('ticketPingRoleIds', 'r1');
    fd.append('ticketPingRoleIds', 'r2'); fd.append('ticketPingRoleIds', 'r3');
    fd.append('ticketCategoryId', 'c9');
    const body = { ticketCategoryId: fd.get('ticketCategoryId') };
    body.ticketPingRoleIds = fd.getAll('ticketPingRoleIds').filter((r) => r);
    assert.deepStrictEqual(body.ticketPingRoleIds, ['r1', 'r2', 'r3']);
    // dashboard.js:965-967 server normalization
    const roleIds = new Set(['r1', 'r2', 'r3']);
    const list = Array.isArray(body.ticketPingRoleIds) ? body.ticketPingRoleIds : (body.ticketPingRoleIds ? [body.ticketPingRoleIds] : []);
    const patch = [...new Set(list.map((r) => String(r)).filter((r) => roleIds.has(r)))];
    assert.deepStrictEqual(patch, ['r1', 'r2', 'r3']);
    // empty selection clears (hidden input only)
    const fd2 = new FormData(); fd2.append('ticketPingRoleIds', '');
    assert.deepStrictEqual(fd2.getAll('ticketPingRoleIds').filter((r) => r), []);
  });
  check('tickets form has id + data-plain-submit; settings.js has dedicated getAll handler; app.js generic formToJSON untouched', () => {
    const ejs = fs.readFileSync(path.join(ROOT, 'dashboard/views/settings.ejs'), 'utf8');
    assert.ok(ejs.includes('id="ticket-settings-form"'));
    assert.ok(ejs.includes('data-plain-submit'));
    const js = fs.readFileSync(path.join(ROOT, 'dashboard/public/js/settings.js'), 'utf8');
    assert.ok(js.includes("'ticket-settings-form'"));
    assert.ok(js.includes("fd.getAll('ticketPingRoleIds')"));
    // per-panel ping-roles + automod still use getAll
    assert.ok(js.includes("fd.getAll('pingRoleIds')"));
    assert.ok(js.includes("fd.getAll('exemptRoles')") && js.includes("fd.getAll('exemptChannels')"));
    const appJs = fs.readFileSync(path.join(ROOT, 'dashboard/public/app.js'), 'utf8');
    assert.ok(appJs.includes('new FormData(form).forEach((v, k) => { data[k] = v; })'));
  });

  console.log('== 5. M-11 poll reaction race (concurrent votes) ==');
  await checkAsync('two concurrent atomic setVote calls both land', async () => {
    const votes = {};
    dbStub.query = async (sql, params) => {
      if (sql.includes('JSON_SET')) {
        const key = params[1].replace(/^\$\."(.*)"$/, '$1');
        votes[key] = params[2];
        return { affectedRows: 1 };
      }
      if (sql.includes('JSON_REMOVE')) {
        const key = params[1].replace(/^\$\."(.*)"$/, '$1');
        delete votes[key];
        return { affectedRows: 1 };
      }
      if (sql.includes('FROM polls')) return [{ id: 1, message_id: 'm1', options: ['A', 'B'], votes: { ...votes }, ended: 0, buttons: 0 }];
      return {};
    };
    await Promise.all([polls.setVote({ id: 1 }, 'uA', 0), polls.setVote({ id: 1 }, 'uB', 1)]);
    assert.deepStrictEqual(votes, { uA: 0, uB: 1 });
  });
  check('old read-modify-write (saveVotes on a stale snapshot) loses a vote — the bug M-11 removes', () => {
    // saveVotes does UPDATE polls SET votes = ? — a WHOLE-BLOB overwrite,
    // not a merge. Two voters read the same pre-vote blob; the second
    // write replaces the first entirely.
    let stored = {};
    const staleSnapshot = { ...stored }; // both voters read the same pre-vote blob
    const voteA = { ...staleSnapshot, uA: 0 };
    const voteB = { ...staleSnapshot, uB: 1 };
    stored = voteA; // first write lands
    stored = voteB; // second write overwrites the whole blob — uA lost
    assert.deepStrictEqual(stored, { uB: 1 });
    assert.ok(!('uA' in stored));
  });
  await checkAsync('two concurrent reaction votes via handleVote both land (atomic path + re-read)', async () => {
    const votes = {};
    dbStub.query = async (sql, params) => {
      if (sql.includes('JSON_SET')) { votes[params[1].replace(/^\$\."(.*)"$/, '$1')] = params[2]; return { affectedRows: 1 }; }
      if (sql.includes('JSON_REMOVE')) { delete votes[params[1].replace(/^\$\."(.*)"$/, '$1')]; return { affectedRows: 1 }; }
      if (sql.includes('FROM polls')) return [{ id: 1, message_id: 'm1', guild_id: 'g1', channel_id: 'c1', options: ['A', 'B'], votes: { ...votes }, ended: 0, buttons: 0 }];
      return {};
    };
    const pollReactions = require(path.join(ROOT, 'src/events/pollReactions'));
    const reactionFor = (emoji, userId) => ({
      partial: false,
      emoji: { name: emoji },
      message: {
        id: 'm1', guildId: 'g1', partial: false, guild: {},
        reactions: { cache: new Map() },
        client: { channels: { fetch: async () => null } },
      },
      fetch: async () => {},
    });
    const user = (id) => ({ id, bot: false });
    await Promise.all([
      pollReactions[0].execute(reactionFor('1️⃣', 'uA'), user('uA')),
      pollReactions[0].execute(reactionFor('2️⃣', 'uB'), user('uB')),
    ]);
    assert.deepStrictEqual(votes, { uA: 0, uB: 1 });
  });
  check('button path still atomic (pollButtons uses setVote/removeVote + re-read)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/events/pollButtons.js'), 'utf8');
    assert.ok(src.includes('await setVote(poll, interaction.user.id, idx)'));
    assert.ok(src.includes('await removeVote(poll, interaction.user.id)'));
    assert.ok(src.includes('getPollByMessage(messageId)'));
    const reactions = fs.readFileSync(path.join(ROOT, 'src/events/pollReactions.js'), 'utf8');
    assert.ok(!/await saveVotes\(/.test(reactions), 'reaction path must not call saveVotes anymore');
    assert.ok(reactions.includes('await setVote(poll, user.id, idx)'));
    assert.ok(reactions.includes('await removeVote(poll, user.id)'));
  });

  console.log('== 6. Dashboard + EJS (server normalization, already-parsed rows) ==');
  check('dashboard.js uses shared helper for applications/embeds APIs + settings-route normalization', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/dashboard.js'), 'utf8');
    assert.ok(src.includes("require('./utils/jsonColumns')"));
    assert.ok(!src.includes("require('./utils/polls')"));
    assert.ok(src.includes('f.questions = parseJsonArray(f.questions)'));
    assert.ok(src.includes('a.answers = parseJsonArray(a.answers)'));
    assert.ok(src.includes('s.embed_json = parseJsonObject(s.embed_json)'));
    assert.ok(src.includes('p.tracks = parseJsonArray(p.tracks)'));
    assert.ok(src.includes('b.embed_json = parseJsonObject(b.embed_json)'));
    assert.ok(!src.includes('JSON.parse(f.questions)') && !src.includes('JSON.parse(r.answers)') && !src.includes('JSON.parse(row.embed_json)'));
  });
  check('settings.ejs renders tickets/applications/scheduled/music/embeds with already-parsed values', () => {
    const ejs = require('ejs');
    const tpl = fs.readFileSync(path.join(ROOT, 'dashboard/views/settings.ejs'), 'utf8');
    const base = {
      guild: { id: '123' }, user: {}, inviteUrl: '', isStaff: false, saved: false, csrfToken: 'test-csrf-token', cspNonce: 'test-nonce',
      channels: [{ id: 'c1', name: 'general', type: 0 }, { id: 'c2', name: 'cat', type: 4 }],
      roles: [{ id: 'r1', name: 'Mod' }, { id: 'r2', name: 'VIP' }, { id: 'r3', name: 'Helper' }],
      settings: { ticketPingRoleIds: ['r1', 'r2'], ticketCategoryId: '', ticketSupportRoleId: '', ticketLogChannelId: '', ticketButtonLabel: '' },
      streamers: [], tickets: [], gameServers: [],
      applicationForms: [{ id: 1, name: 'Form', questions: ['Q1', 'Q2'], pending_count: 1, total_count: 2 }],
      pendingApplications: [{ id: 5, form_name: 'Form', user_id: 'u1', answers: ['A1', 'A2'] }],
      inviteLeaderboard: [], inviteStats: [],
      automodSettings: { banned_words: '["bad"]', exempt_roles: '["r1"]', exempt_channels: '[]' }, automodActions: [],
      suggestions: [], premiumSettings: null, shopItems: [], customCommands: [], faqs: [],
      scheduledMessages: [{ id: 7, channel_id: 'c1', send_at: '2026-12-07', content: '', embed_json: { title: 'Hello embed' } }],
      countingSettings: null, birthdays: [], reactionRoleMappings: [], analyticsData: null, giveaways: [], aiUsage: null, aiConfigured: false,
      mcWidgets: [], voiceStats: [], voiceRate: null, colorRoles: [], modmailThreads: [], modmailBlocks: [],
      playlists: [{ id: 1, name: 'Mix', user_id: 'u1', tracks: [{ title: 'a' }, { title: 'b' }], updated_at: 'x' }],
      triviaSettings: null, triviaLeaderboard: [], roleMenus: [], milestoneSettings: null, milestoneNext: null, translateSettings: null,
      ticketPanels: [], inviteRoleRules: [], prestigeLeaderboard: [], countdowns: [], emojis: [], workJobs: [], recentRobs: [], tempBans: [],
      lotteryStatus: null, lotteryDraws: [], serverRules: null, identity: null, commandCatalog: [], scheduledEventsList: [], wordleLeaderboard: [],
      wordleToday: null, slowmodeSchedules: [], statusRoleRules: [],
      builtEmbeds: [{ id: 1, channel_id: 'c1', message_id: 'm1', embed_json: { title: 'Built', description: 'd', color: '#5865f2' } }],
      pastPolls: [], ticketRatingStats: null, inviteRewardList: [], inactiveMembers: null, threadOverrides: [], pendingConfessions: [],
      tempRoles: [], xpShopItems: [], commandToggles: [], tempvcHubs: [], logChannels: null, logChannelsEffective: {}, logChannelTypes: [],
    };
    const render = (mod) => ejs.render(tpl, { ...base, module: mod }, { filename: 'dashboard/views/settings.ejs' });
    const t = render('tickets');
    assert.ok(t.includes('id="ticket-settings-form"') && t.includes('data-plain-submit'));
    assert.ok(render('applications').includes('A1'));
    assert.ok(render('scheduled').includes('Hello embed'));
    assert.ok(render('music').includes('<td>2</td>'));
    assert.ok(render('embeds').includes('Built'));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('VERIFY SCRIPT CRASH:', e); process.exit(1); });
