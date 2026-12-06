// Verify script for the 2.0.0 moderation-safety fixes
// (H-09, H-10, H-11, H-12, M-21, M-22, M-26, L-15, L-16, L-17, L-18, L-21, L-22).
// Run: NODE_PATH=/home/hatch/workspace/discord-bot/node_modules node tmp/verify-2.0.0-moderation.js
// Everything runs against stubs — no live Discord, no live MySQL. The database
// and guild-settings modules are stubbed in require.cache before any src
// module is loaded; behaviour is switched per section via dbHandler /
// guildSettingsObj. SQL migrations (no live MySQL here) are verified by
// asserting on the migration source + schema files.
'use strict';
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const { Collection, Events } = require('discord.js');

const ROOT = path.join(__dirname, '..');
const WARNS_PATH = path.join(ROOT, 'src/data/warns.json');
const warnsExistedBefore = fs.existsSync(WARNS_PATH);

// ---- Stub: config (the real loader process.exit(1)s when config.json is
// missing — this worktree has none; it is gitignored and lives only on the
// server / main checkout). Only embedColor / leveling are read by the
// modules under test.
require.cache[require.resolve(path.join(ROOT, 'src/utils/config.js'))] = {
  id: 'config-stub', filename: 'config-stub', loaded: true,
  exports: { embedColor: '#5865F2', leveling: { maxLevel: 100 } },
};

// ---- Stub: database -------------------------------------------------------
const dbQueries = []; // { sql, params }
let dbEnabled = false;
let dbHandler = null; // (sql, params, detailed) => full return value, or undefined for default
const dbStub = {
  isEnabled: () => dbEnabled,
  query: async (sql, params = []) => {
    dbQueries.push({ sql, params });
    if (dbHandler) {
      const r = await dbHandler(sql, params, false);
      if (r !== undefined) return r;
    }
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { insertId: 7, affectedRows: 1 };
    return [];
  },
  queryDetailed: async (sql, params = []) => {
    dbQueries.push({ sql, params });
    if (dbHandler) {
      const r = await dbHandler(sql, params, true);
      if (r !== undefined) return r;
    }
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return { rows: { insertId: 7, affectedRows: 1 }, error: null };
    return { rows: [], error: null };
  },
  incrementWarns: async () => {},
  logCommand: async () => {},
};
require.cache[require.resolve(path.join(ROOT, 'src/utils/database.js'))] = {
  id: 'db-stub', filename: 'db-stub', loaded: true, exports: dbStub,
};

// ---- Stub: guild settings ---------------------------------------------------
let guildSettingsObj = {};
const gsStub = {
  getGuildSettings: async () => ({ ...guildSettingsObj }),
  setGuildSettings: async (id, patch) => {
    Object.assign(guildSettingsObj, patch);
    return { saved: true, settings: { ...guildSettingsObj } };
  },
  invalidate: () => {},
  DEFAULTS: {},
};
require.cache[require.resolve(path.join(ROOT, 'src/utils/guildSettings.js'))] = {
  id: 'gs-stub', filename: 'gs-stub', loaded: true, exports: gsStub,
};

// ---- Stub: log channels -----------------------------------------------------
const sentModlogEmbeds = [];
let modlogChannelStub = null;
const lcStub = {
  fetchLogChannel: async () => modlogChannelStub,
  resolveLogChannel: async () => (modlogChannelStub ? modlogChannelStub.id : null),
  mirrorLogChannel: async () => {},
};
require.cache[require.resolve(path.join(ROOT, 'src/utils/logChannels.js'))] = {
  id: 'lc-stub', filename: 'lc-stub', loaded: true, exports: lcStub,
};

// ---- Load the modules under test (after the stubs) -------------------------
const antinukeEvents = require(path.join(ROOT, 'src/events/antinukeEvents.js'));
const antinuke = require(path.join(ROOT, 'src/utils/antinuke.js'));
const verification = require(path.join(ROOT, 'src/utils/verification.js'));
const messageLog = require(path.join(ROOT, 'src/events/messageLog.js'));
const automod = require(path.join(ROOT, 'src/utils/automod.js'));
const contentFilter = require(path.join(ROOT, 'src/utils/contentFilter.js'));
const tempbanUtil = require(path.join(ROOT, 'src/utils/tempban.js'));
const banCmd = require(path.join(ROOT, 'src/commands/moderation/ban.js'));
const kickCmd = require(path.join(ROOT, 'src/commands/moderation/kick.js'));
const timeoutCmd = require(path.join(ROOT, 'src/commands/moderation/timeout.js'));
const warnCmd = require(path.join(ROOT, 'src/commands/moderation/warn.js'));
const clearCmd = require(path.join(ROOT, 'src/commands/moderation/clear.js'));
const setlevelCmd = require(path.join(ROOT, 'src/commands/leveling/setlevel.js'));
const { addWarn, getWarns } = require(path.join(ROOT, 'src/utils/warns.js'));

// ---- Helpers ----------------------------------------------------------------
let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok: ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FAIL: ${name}\n      ${String(err && err.message ? err.message : err).split('\n').join('\n      ')}`);
  }
}

function makeMember({ id, pos = 0, perms = [], bannable = true, kickable = true, moderatable = true, timeoutImpl, kickImpl } = {}) {
  return {
    id,
    roles: { highest: { position: pos }, cache: new Collection() },
    permissions: { has: (p) => (Array.isArray(p) ? p.every((x) => perms.includes(x)) : perms.includes(p)) },
    bannable, kickable, moderatable,
    timeout: timeoutImpl || (async () => {}),
    kick: kickImpl || (async () => {}),
  };
}

function makeInteraction(overrides = {}) {
  const replies = [];
  const base = {
    user: { id: 'invoker1', tag: 'Invoker#1' },
    member: makeMember({ id: 'invoker1', pos: 50 }),
    guildId: 'g1',
    guild: null,
    client: { user: { id: 'botid' } },
    options: {},
    reply: async (payload) => { replies.push(payload); return payload; },
    _replies: replies,
  };
  return Object.assign(base, overrides);
}

function replyText(interaction) {
  const r = interaction._replies[interaction._replies.length - 1];
  const e = r && r.embeds && r.embeds[0];
  if (!e) return JSON.stringify(r);
  const d = typeof e.toJSON === 'function' ? e.toJSON() : e;
  return `${d.title || ''} ${d.description || ''}`;
}

function makeOptions(values) {
  return {
    getUser: (n) => (values[n] !== undefined ? values[n] : null),
    getString: (n) => (values[n] !== undefined ? values[n] : null),
    getInteger: (n) => (values[n] !== undefined ? values[n] : null),
    getBoolean: (n) => (values[n] !== undefined ? values[n] : null),
    getSubcommand: () => values.__sub || null,
    getRole: (n) => (values[n] !== undefined ? values[n] : null),
    getChannel: (n) => (values[n] !== undefined ? values[n] : null),
  };
}

function setGuildSettings(obj) { guildSettingsObj = { ...obj }; }
function resetDb() { dbQueries.length = 0; dbHandler = null; }

const ADMIN_PERMS = ['Administrator', 'BanMembers', 'KickMembers', 'ManageChannels', 'ManageMessages'];

async function main() {
  // ==========================================================================
  console.log('H-09: resolveExecutor has no wrong-person fallback');
  // ==========================================================================
  const auditGuild = {
    id: 'g-audit',
    fetchAuditLogs: async () => ({
      entries: new Collection([
        ['e1', { id: 'e1', target: { id: 'chan-X' }, executor: { id: 'userA' }, createdTimestamp: Date.now() }],
        ['e2', { id: 'e2', target: { id: 'chan-Y' }, executor: { id: 'userB' }, createdTimestamp: Date.now() }],
      ]),
    }),
  };
  await check('matching target resolves to its own executor (userB for chan-Y)', async () => {
    assert.strictEqual(await antinukeEvents.resolveExecutor(auditGuild, 0, 'chan-Y'), 'userB');
  });
  await check('no matching target returns null (not the freshest other entry)', async () => {
    assert.strictEqual(await antinukeEvents.resolveExecutor(auditGuild, 0, 'chan-Z'), null);
  });
  await check('stale-only matching entry returns null', async () => {
    const staleGuild = {
      id: 'g-stale',
      fetchAuditLogs: async () => ({
        entries: new Collection([
          ['e1', { id: 'e1', target: { id: 'chan-X' }, executor: { id: 'userA' }, createdTimestamp: Date.now() - 120_000 }],
        ]),
      }),
    };
    assert.strictEqual(await antinukeEvents.resolveExecutor(staleGuild, 0, 'chan-X'), null);
  });
  await check('audit fetch failure returns null', async () => {
    const badGuild = { id: 'g-bad', fetchAuditLogs: async () => { throw new Error('no perms'); } };
    assert.strictEqual(await antinukeEvents.resolveExecutor(badGuild, 0, 'chan-X'), null);
  });

  // ==========================================================================
  console.log('H-10: routine moderation is not counted; admins get a higher bar');
  // ==========================================================================
  await check('isRoutineModeration: BanMembers + member_ban is routine', async () => {
    assert.strictEqual(antinuke.isRoutineModeration(makeMember({ perms: ['BanMembers'] }), 'member_ban'), true);
  });
  await check('isRoutineModeration: KickMembers + member_kick is routine', async () => {
    assert.strictEqual(antinuke.isRoutineModeration(makeMember({ perms: ['KickMembers'] }), 'member_kick'), true);
  });
  await check('isRoutineModeration: no permission + member_ban still counts', async () => {
    assert.strictEqual(antinuke.isRoutineModeration(makeMember({ perms: [] }), 'member_ban'), false);
  });
  await check('isRoutineModeration: BanMembers does not exempt channel deletes', async () => {
    assert.strictEqual(antinuke.isRoutineModeration(makeMember({ perms: ['BanMembers'] }), 'channel_delete'), false);
  });
  await check('isRoutineModeration: unknown member (null) still counts', async () => {
    assert.strictEqual(antinuke.isRoutineModeration(null, 'member_ban'), false);
  });
  await check('thresholdFor: admin 15 vs normal 5 (threshold 5); admin 30 at threshold 10', async () => {
    assert.strictEqual(antinuke.thresholdFor({ threshold: 5 }, makeMember({ perms: ADMIN_PERMS })), 15);
    assert.strictEqual(antinuke.thresholdFor({ threshold: 5 }, makeMember({ perms: [] })), 5);
    assert.strictEqual(antinuke.thresholdFor({ threshold: 10 }, makeMember({ perms: ADMIN_PERMS })), 30);
    assert.strictEqual(antinuke.adminThreshold(5), 15);
  });
  await check('checkThreshold: 5 events trips a normal member but not an admin', async () => {
    setGuildSettings({ antInukeEnabled: true, antInukeAction: 'kick', antInukeThreshold: 5, antInukeLogChannelId: '', antInukeWhitelistRoles: [] });
    antinuke.resetWindowCache();
    const guild = { id: 'g1' };
    for (let i = 0; i < 5; i++) await antinuke.recordEvent('g1', 'userU', 'channel_delete', `chan-${i}`);
    assert.strictEqual(await antinuke.checkThreshold(guild, 'userU', makeMember({ perms: [] })), true);
    assert.strictEqual(await antinuke.checkThreshold(guild, 'userU', makeMember({ perms: ADMIN_PERMS })), false);
    for (let i = 0; i < 10; i++) await antinuke.recordEvent('g1', 'userU', 'channel_delete', `chan-x${i}`);
    assert.strictEqual(await antinuke.checkThreshold(guild, 'userU', makeMember({ perms: ADMIN_PERMS })), true);
    antinuke.resetWindowCache();
  });
  await check('takeAction: admin at 5 events is refused; at 15 is kicked', async () => {
    dbEnabled = true;
    resetDb();
    setGuildSettings({ antInukeEnabled: true, antInukeAction: 'kick', antInukeThreshold: 5, antInukeLogChannelId: '', antInukeWhitelistRoles: [] });
    antinuke.resetWindowCache();
    let kicks = 0;
    const adminMember = makeMember({ id: 'admin1', pos: 90, perms: ADMIN_PERMS, kickImpl: async () => { kicks += 1; } });
    const client = { user: { id: 'botid' }, users: { fetch: async () => ({ send: async () => {} }) }, channels: { fetch: async () => null } };
    const guild = {
      id: 'g1', name: 'Test Guild', ownerId: 'owner1', client,
      members: { cache: new Collection([['admin1', adminMember]]), fetch: async (id) => (id === 'admin1' ? adminMember : null) },
    };
    for (let i = 0; i < 5; i++) await antinuke.recordEvent('g1', 'admin1', 'channel_delete', `c${i}`);
    const refused = await antinuke.takeAction(guild, { id: 'admin1', tag: 'Admin#1' });
    assert.strictEqual(refused.acted, false);
    assert.match(refused.reason, /Administrator/);
    assert.strictEqual(kicks, 0);
    for (let i = 0; i < 10; i++) await antinuke.recordEvent('g1', 'admin1', 'channel_delete', `cx${i}`);
    const acted = await antinuke.takeAction(guild, { id: 'admin1', tag: 'Admin#1' });
    assert.strictEqual(acted.acted, true);
    assert.strictEqual(kicks, 1);
    antinuke.resetWindowCache();
    dbEnabled = false;
  });

  // ==========================================================================
  console.log('H-11: invoker hierarchy on ban/kick/timeout (+ L-15 self-check)');
  // ==========================================================================
  await check('/ban refuses a lower mod banning a higher member', async () => {
    const bans = [];
    const target = makeMember({ id: 'target1', pos: 10, bannable: true });
    const guild = {
      ownerId: 'owner1',
      members: { cache: new Collection([['target1', target]]), fetch: async () => target, ban: async (id, o) => { bans.push(id); } },
    };
    const interaction = makeInteraction({ guild, options: makeOptions({ user: { id: 'target1', tag: 'Target#1' }, reason: 'r', delete_days: 0 }) });
    interaction.member = makeMember({ id: 'invoker1', pos: 5 });
    await banCmd.execute(interaction);
    assert.match(replyText(interaction), /higher or equal top role/);
    assert.strictEqual(bans.length, 0);
  });
  await check('/ban allows a higher mod, and allows the guild owner regardless', async () => {
    const bans = [];
    const target = makeMember({ id: 'target1', pos: 10, bannable: true });
    const guild = {
      ownerId: 'owner1',
      members: { cache: new Collection([['target1', target]]), fetch: async () => target, ban: async (id) => { bans.push(id); } },
    };
    const i1 = makeInteraction({ guild, options: makeOptions({ user: { id: 'target1', tag: 'Target#1' }, reason: 'r', delete_days: 0 }) });
    i1.member = makeMember({ id: 'invoker1', pos: 50 });
    await banCmd.execute(i1);
    assert.match(replyText(i1), /was banned/);
    const i2 = makeInteraction({ guild, user: { id: 'owner1', tag: 'Owner#1' }, options: makeOptions({ user: { id: 'target1', tag: 'Target#1' }, reason: 'r', delete_days: 0 }) });
    i2.member = makeMember({ id: 'owner1', pos: 1 });
    await banCmd.execute(i2);
    assert.strictEqual(bans.length, 2);
  });
  await check('/kick refuses a lower mod kicking a higher member', async () => {
    let kicks = 0;
    const target = makeMember({ id: 'target1', pos: 10, kickable: true, kickImpl: async () => { kicks += 1; } });
    const guild = { ownerId: 'owner1', members: { cache: new Collection([['target1', target]]), fetch: async () => target } };
    const interaction = makeInteraction({ guild, options: makeOptions({ user: { id: 'target1', tag: 'Target#1' }, reason: 'r' }) });
    interaction.member = makeMember({ id: 'invoker1', pos: 5 });
    await kickCmd.execute(interaction);
    assert.match(replyText(interaction), /higher or equal top role/);
    assert.strictEqual(kicks, 0);
  });
  await check('/timeout refuses self-timeout (L-15) and a lower mod timing out a higher member', async () => {
    let timeouts = 0;
    const target = makeMember({ id: 'target1', pos: 10, moderatable: true, timeoutImpl: async () => { timeouts += 1; } });
    const guild = { ownerId: 'owner1', members: { cache: new Collection([['target1', target]]), fetch: async () => target } };
    const self = makeInteraction({ guild, options: makeOptions({ user: { id: 'invoker1', tag: 'Invoker#1' }, minutes: 5, reason: 'r' }) });
    await timeoutCmd.execute(self);
    assert.match(replyText(self), /cannot timeout yourself/);
    const lower = makeInteraction({ guild, options: makeOptions({ user: { id: 'target1', tag: 'Target#1' }, minutes: 5, reason: 'r' }) });
    lower.member = makeMember({ id: 'invoker1', pos: 5 });
    await timeoutCmd.execute(lower);
    assert.match(replyText(lower), /higher or equal top role/);
    assert.strictEqual(timeouts, 0);
    const higher = makeInteraction({ guild, options: makeOptions({ user: { id: 'target1', tag: 'Target#1' }, minutes: 5, reason: 'r' }) });
    higher.member = makeMember({ id: 'invoker1', pos: 50 });
    await timeoutCmd.execute(higher);
    assert.match(replyText(higher), /timed out for \*\*5 minute/);
    assert.strictEqual(timeouts, 1);
  });

  // ==========================================================================
  console.log('H-12: verification failure returns ok:false and logs failed');
  // ==========================================================================
  await check('grantVerification failure -> ok:false, verification_logs failed', async () => {
    dbEnabled = true;
    resetDb();
    setGuildSettings({ verificationRoleId: 'role1', verificationEnabled: true });
    const role = { id: 'role1', name: 'Verified' };
    const guild = { id: 'g1', roles: { cache: new Collection([['role1', role]]) } };
    const member = { id: 'u1', guild, roles: { add: async () => { throw new Error('Missing Permissions'); } } };
    const result = await verification.grantVerification(member, 'button');
    assert.strictEqual(result.ok, false);
    assert.match(result.reason, /could not grant/i);
    const insert = dbQueries.find((q) => /INSERT INTO verification_logs/.test(q.sql));
    assert.ok(insert, 'expected a verification_logs insert');
    assert.strictEqual(insert.params[3], 'failed');
    dbEnabled = false;
  });
  await check('grantVerification success -> ok:true, verification_logs granted', async () => {
    dbEnabled = true;
    resetDb();
    setGuildSettings({ verificationRoleId: 'role1', verificationEnabled: true });
    const role = { id: 'role1', name: 'Verified' };
    const guild = { id: 'g1', roles: { cache: new Collection([['role1', role]]) } };
    let added = null;
    const member = { id: 'u1', guild, roles: { add: async (r) => { added = r; } } };
    const result = await verification.grantVerification(member, 'button');
    assert.strictEqual(result.ok, true);
    assert.strictEqual(added, role);
    const insert = dbQueries.find((q) => /INSERT INTO verification_logs/.test(q.sql));
    assert.strictEqual(insert.params[3], 'granted');
    dbEnabled = false;
  });

  // ==========================================================================
  console.log('L-16: challenges keyed by guild+user; captcha checks enabled');
  // ==========================================================================
  await check('same user verifying in two guilds keeps two separate challenges', async () => {
    setGuildSettings({ verificationRoleId: 'role1', verificationEnabled: true });
    verification.pendingChallenges.clear();
    let added = 0;
    const mkInteraction = (guildId) => ({
      guildId, user: { id: 'u1' },
      showModal: async () => {},
    });
    await verification.openCaptchaModal(mkInteraction('gA'));
    await verification.openCaptchaModal(mkInteraction('gB'));
    assert.strictEqual(verification.pendingChallenges.size, 2);
    assert.ok(verification.pendingChallenges.has('gA:u1'));
    assert.ok(verification.pendingChallenges.has('gB:u1'));
    const answerA = verification.pendingChallenges.get('gA:u1').answer;
    const role = { id: 'role1', name: 'Verified' };
    const guild = { id: 'gA', roles: { cache: new Collection([['role1', role]]) } };
    const member = { id: 'u1', guild, roles: { add: async () => { added += 1; } } };
    const replies = [];
    const submit = {
      guildId: 'gA', user: { id: 'u1' }, member,
      fields: { getTextInputValue: () => answerA },
      reply: async (p) => { replies.push(p); },
    };
    await verification.answerCaptcha(submit);
    assert.strictEqual(added, 1);
    assert.match(replyText({ _replies: replies }), /Verified!/);
    assert.strictEqual(verification.pendingChallenges.has('gB:u1'), true, 'other guild challenge must survive');
    verification.pendingChallenges.clear();
  });
  await check('answerCaptcha refuses when verification was disabled after issue', async () => {
    setGuildSettings({ verificationRoleId: 'role1', verificationEnabled: true });
    verification.pendingChallenges.clear();
    await verification.openCaptchaModal({ guildId: 'gA', user: { id: 'u1' }, showModal: async () => {} });
    const answer = verification.pendingChallenges.get('gA:u1').answer;
    setGuildSettings({ verificationRoleId: 'role1', verificationEnabled: false });
    let added = 0;
    const role = { id: 'role1', name: 'Verified' };
    const guild = { id: 'gA', roles: { cache: new Collection([['role1', role]]) } };
    const member = { id: 'u1', guild, roles: { add: async () => { added += 1; } } };
    const replies = [];
    const submit = {
      guildId: 'gA', user: { id: 'u1' }, member,
      fields: { getTextInputValue: () => answer },
      reply: async (p) => { replies.push(p); },
    };
    await verification.answerCaptcha(submit);
    assert.strictEqual(added, 0);
    assert.match(replyText({ _replies: replies }), /Verification is off/);
    verification.pendingChallenges.clear();
  });

  // ==========================================================================
  console.log('M-26 + warn H-11: threshold fires exactly once; /warn add checks');
  // ==========================================================================
  await check('/warn add refuses self / owner / higher member', async () => {
    setGuildSettings({ warnThreshold: 3, warnAction: 'timeout' });
    const target = makeMember({ id: 'target1', pos: 10, moderatable: true });
    const guild = { ownerId: 'owner1', members: { cache: new Collection([['target1', target]]), fetch: async () => target } };
    const self = makeInteraction({ guild, options: makeOptions({ __sub: 'add', user: { id: 'invoker1', tag: 'Invoker#1' }, reason: 'r' }) });
    await warnCmd.execute(self);
    assert.match(replyText(self), /cannot warn yourself/);
    const owner = makeInteraction({ guild, options: makeOptions({ __sub: 'add', user: { id: 'owner1', tag: 'Owner#1' }, reason: 'r' }) });
    await warnCmd.execute(owner);
    assert.match(replyText(owner), /cannot warn the server owner/);
    const higher = makeInteraction({ guild, options: makeOptions({ __sub: 'add', user: { id: 'target1', tag: 'Target#1' }, reason: 'r' }) });
    higher.member = makeMember({ id: 'invoker1', pos: 5 });
    await warnCmd.execute(higher);
    assert.match(replyText(higher), /higher or equal top role/);
  });
  await check('warn threshold auto-action fires on the 3rd warn only, not the 4th', async () => {
    setGuildSettings({ warnThreshold: 3, warnAction: 'timeout' });
    let timeouts = 0;
    const target = makeMember({ id: 'warnu1', pos: 10, moderatable: true, timeoutImpl: async () => { timeouts += 1; } });
    const guild = { ownerId: 'owner1', members: { cache: new Collection([['warnu1', target]]), fetch: async () => target } };
    const mk = () => {
      const i = makeInteraction({ guild, options: makeOptions({ __sub: 'add', user: { id: 'warnu1', tag: 'Warned#1' }, reason: 'test warn' }) });
      i.member = makeMember({ id: 'invoker1', pos: 50 });
      return i;
    };
    // Seed 2 warns directly so the next add is exactly the threshold.
    addWarn('g1', 'warnu1', { reason: 'seed 1', moderator: 't' });
    addWarn('g1', 'warnu1', { reason: 'seed 2', moderator: 't' });
    assert.strictEqual(getWarns('g1', 'warnu1').length, 2);
    const third = mk();
    await warnCmd.execute(third);
    assert.strictEqual(timeouts, 1);
    assert.match(replyText(third), /timed out for 10 minutes/);
    const fourth = mk();
    await warnCmd.execute(fourth);
    assert.strictEqual(timeouts, 1, '4th warn must not re-fire the auto-action');
    assert.doesNotMatch(replyText(fourth), /Warn threshold/);
  });

  // ==========================================================================
  console.log('M-21: MessageBulkDelete handler logs count + ids');
  // ==========================================================================
  await check('bulk delete writes a bulk_deleted row and a modlog embed', async () => {
    dbEnabled = true;
    resetDb();
    sentModlogEmbeds.length = 0;
    const sent = [];
    modlogChannelStub = { id: 'log1', send: async (p) => { sent.push(p); } };
    const guildStub = {
      id: 'g1',
      members: { me: { permissions: { has: () => true } } },
      fetchAuditLogs: async () => ({
        entries: new Collection([
          ['e1', { id: 'e1', target: { id: 'ch1' }, executor: { tag: 'Mod#1', id: '222222222222222222' }, createdAt: new Date() }],
        ]),
      }),
    };
    const msgs = new Collection([
      ['m1', { id: 'm1', channelId: 'ch1', guild: guildStub, author: { id: 'a1', tag: 'A#1', bot: false }, content: 'hello world' }],
      ['m2', { id: 'm2', channelId: 'ch1', guild: guildStub, author: { id: 'a2', tag: 'A#2', bot: false }, content: 'second message' }],
      ['m3', { id: 'm3', channelId: 'ch1', guild: guildStub, author: { id: 'a3', tag: 'A#3', bot: false }, content: undefined }],
    ]);
    const handler = messageLog.find((e) => e.name === Events.MessageBulkDelete);
    assert.ok(handler, 'MessageBulkDelete handler must exist');
    await handler.execute(msgs);
    const insert = dbQueries.find((q) => /INSERT INTO message_logs/.test(q.sql));
    assert.ok(insert, 'expected a message_logs insert');
    assert.ok(insert.sql.includes("'bulk_deleted'"), 'row must use action bulk_deleted');
    assert.strictEqual(insert.params[3], '222222222222222222', 'user_id holds the deleter id');
    assert.match(insert.params[4], /m1, m2, m3/);
    assert.match(insert.params[4], /Bulk delete of 3 message/);
    assert.strictEqual(sent.length, 1);
    const embed = sent[0].embeds[0].toJSON();
    assert.match(embed.title, /bulk-deleted/i);
    const desc = embed.description;
    assert.match(desc, /\*\*Count:\*\* 3/);
    assert.match(desc, /Mod#1/);
    assert.match(desc, /m1, m2, m3/);
    assert.match(desc, /available for 2 cached message/);
    modlogChannelStub = null;
    dbEnabled = false;
  });

  // ==========================================================================
  console.log('M-22 + L-21: content-rule cooldown; automod/filter settings cached');
  // ==========================================================================
  const automodRow = {
    enabled: 1, spam_max_messages: 5, spam_window_seconds: 5, spam_action: 'delete_warn',
    spam_timeout_minutes: 10, banned_words: JSON.stringify(['badword']), block_links: 0,
    block_invites: 0, exempt_roles: '[]', exempt_channels: '[]', log_channel_id: null,
    dup_enabled: 0, dup_max: 3, caps_enabled: 0, caps_min_length: 10, caps_percent: 70,
    mention_enabled: 0, mention_max: 5, link_max: 0, antispam_action: 'delete_warn',
  };
  await check('banned-word burst: 3 messages -> 1 warn, 1 automod_actions row, all 3 deleted', async () => {
    dbEnabled = true;
    resetDb();
    automod.resetSettingsCache();
    contentFilter.resetRulesCache();
    automod.resetContentActionCooldowns();
    setGuildSettings({ newMemberLinkEnabled: false });
    dbHandler = (sql) => {
      if (/FROM automod_settings/.test(sql)) return [automodRow];
      if (/FROM content_filter_rules/.test(sql)) return [];
      return undefined;
    };
    const warnsBefore = getWarns('g1', 'u1').length;
    let deletes = 0;
    const mkMsg = (id) => ({
      id, author: { id: 'u1', bot: false },
      guild: { id: 'g1', channels: { cache: new Collection(), fetch: async () => null } },
      member: {
        permissions: { has: () => false },
        roles: { cache: new Collection() },
        joinedTimestamp: Date.now() - 30 * 864e5,
        timeout: async () => {},
      },
      content: 'this has badword in it',
      channel: { id: 'ch1', send: async () => null },
      delete: async () => { deletes += 1; },
      client: { user: { id: 'botid' } },
      mentions: { users: new Collection(), roles: new Collection() },
    });
    const r1 = await automod.handleMessage(mkMsg('msg1'));
    const r2 = await automod.handleMessage(mkMsg('msg2'));
    const r3 = await automod.handleMessage(mkMsg('msg3'));
    assert.strictEqual(r1.deleted, true);
    assert.strictEqual(r1.cooledDown, undefined);
    assert.strictEqual(r2.deleted, true);
    assert.strictEqual(r2.cooledDown, true);
    assert.strictEqual(r3.cooledDown, true);
    assert.strictEqual(deletes, 3, 'every offending message is still deleted');
    assert.strictEqual(getWarns('g1', 'u1').length - warnsBefore, 1, 'only one warn for the burst');
    const actionRows = dbQueries.filter((q) => /INSERT INTO automod_actions/.test(q.sql));
    assert.strictEqual(actionRows.length, 1, 'only one automod_actions row for the burst');
    dbHandler = null;
    dbEnabled = false;
  });
  await check('L-21: automod_settings + content_filter_rules queried once for 3 messages', async () => {
    dbEnabled = true;
    resetDb();
    automod.resetSettingsCache();
    contentFilter.resetRulesCache();
    automod.resetContentActionCooldowns();
    setGuildSettings({ newMemberLinkEnabled: false });
    dbHandler = (sql) => {
      if (/FROM automod_settings/.test(sql)) return [automodRow];
      if (/FROM content_filter_rules/.test(sql)) return [];
      return undefined;
    };
    const mkMsg = (id, content) => ({
      id, author: { id: 'u2', bot: false },
      guild: { id: 'g1', channels: { cache: new Collection(), fetch: async () => null } },
      member: { permissions: { has: () => false }, roles: { cache: new Collection() }, joinedTimestamp: Date.now() - 30 * 864e5, timeout: async () => {} },
      content, channel: { id: 'ch1', send: async () => null },
      delete: async () => {}, client: { user: { id: 'botid' } },
      mentions: { users: new Collection(), roles: new Collection() },
    });
    await automod.handleMessage(mkMsg('a1', 'clean message one'));
    await automod.handleMessage(mkMsg('a2', 'clean message two'));
    await automod.handleMessage(mkMsg('a3', 'clean message three'));
    assert.strictEqual(dbQueries.filter((q) => /FROM automod_settings/.test(q.sql)).length, 1);
    assert.strictEqual(dbQueries.filter((q) => /FROM content_filter_rules/.test(q.sql)).length, 1);
    dbHandler = null;
    dbEnabled = false;
  });
  await check('L-21: setSettings updates the cache; content-filter invalidate refetches', async () => {
    dbEnabled = true;
    resetDb();
    automod.resetSettingsCache();
    contentFilter.resetRulesCache();
    dbHandler = (sql) => {
      if (/FROM automod_settings/.test(sql)) return [automodRow];
      if (/FROM content_filter_rules/.test(sql)) return [{ id: 1, guild_id: 'g1', type: 'word', value: 'badword', action: 'delete_warn', severity: 'medium' }];
      return undefined;
    };
    const before = await automod.getSettings('g1');
    assert.deepStrictEqual(before.bannedWords, ['badword']);
    await automod.setSettings('g1', { bannedWords: ['other'] });
    const after = await automod.getSettings('g1');
    assert.deepStrictEqual(after.bannedWords, ['other']);
    const rules1 = await contentFilter.getRules('g1');
    const rules2 = await contentFilter.getRules('g1');
    assert.strictEqual(rules1, rules2, 'second getRules must return the cached array');
    assert.strictEqual(dbQueries.filter((q) => /FROM content_filter_rules/.test(q.sql)).length, 1);
    contentFilter.invalidateRules('g1');
    await contentFilter.getRules('g1');
    assert.strictEqual(dbQueries.filter((q) => /FROM content_filter_rules/.test(q.sql)).length, 2);
    dbHandler = null;
    dbEnabled = false;
  });
  await check('L-21: slowmode documents the host-local timezone (no per-guild TZ)', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/slowmode.js'), 'utf8');
    assert.match(src, /HOST's local hour/);
    assert.match(src, /no guild timezone setting/);
    const cmdSrc = fs.readFileSync(path.join(ROOT, 'src/commands/moderation/slowmode-schedule.js'), 'utf8');
    assert.match(cmdSrc, /host's local time/);
  });

  // ==========================================================================
  console.log('L-17: tempban expiry — gone guild closed, transient retried; dup insert safe');
  // ==========================================================================
  await check('processExpiredTempbans marks a permanently-gone guild done (no endless retry)', async () => {
    dbEnabled = true;
    resetDb();
    let rows = [{ id: 1, guild_id: 'gone-guild', user_id: 'u1', expires_at: new Date(Date.now() - 1000) }];
    const errorLogMessages = [];
    dbHandler = (sql, params) => {
      if (/FROM temp_bans/.test(sql)) return [...rows];
      if (/UPDATE temp_bans SET unbanned = 1/.test(sql)) {
        rows = rows.filter((r) => r.id !== params[0]);
        return { affectedRows: 1 };
      }
      if (/INSERT INTO error_logs/.test(sql)) errorLogMessages.push(params);
      return undefined;
    };
    const client = { guilds: { fetch: async () => { throw Object.assign(new Error('Unknown Guild'), { code: 10004 }); } } };
    const n1 = await tempbanUtil.processExpiredTempbans(client);
    assert.strictEqual(n1, 0);
    assert.strictEqual(rows.length, 0, 'row must be marked done');
    assert.ok(errorLogMessages.some((p) => String(p).includes('guild gone')), 'expected a guild-gone warn, not a skip');
    const n2 = await tempbanUtil.processExpiredTempbans(client);
    assert.strictEqual(n2, 0);
    assert.strictEqual(errorLogMessages.filter((p) => String(p).includes('guild gone')).length, 1, 'second tick must not re-log');
    dbHandler = null;
    dbEnabled = false;
  });
  await check('processExpiredTempbans retries a transient guild-fetch failure', async () => {
    dbEnabled = true;
    resetDb();
    const rows = [{ id: 2, guild_id: 'g1', user_id: 'u1', expires_at: new Date(Date.now() - 1000) }];
    const errorLogMessages = [];
    dbHandler = (sql, params) => {
      if (/FROM temp_bans/.test(sql)) return [...rows];
      if (/INSERT INTO error_logs/.test(sql)) errorLogMessages.push(params);
      return undefined;
    };
    const client = { guilds: { fetch: async () => { throw Object.assign(new Error('connect ECONNRESET'), { code: 'ECONNRESET' }); } } };
    await tempbanUtil.processExpiredTempbans(client);
    assert.strictEqual(rows.length, 1, 'transient failure must leave the row for the next tick');
    assert.ok(errorLogMessages.some((p) => String(p).includes('skipped: guild not found')));
    dbHandler = null;
    dbEnabled = false;
  });
  await check('recordTempban duplicate-key returns the existing active row id', async () => {
    dbEnabled = true;
    resetDb();
    const existing = { id: 42, guild_id: 'g1', user_id: 'u1', banned_by: 'm', reason: 'r', banned_at: new Date(), expires_at: new Date(Date.now() + 3600e3) };
    dbHandler = (sql, params, detailed) => {
      if (detailed && /INSERT INTO temp_bans/.test(sql)) {
        return { rows: null, error: { errno: 1062, code: 'ER_DUP_ENTRY', sqlMessage: 'Duplicate entry', message: 'Duplicate entry' } };
      }
      if (/FROM temp_bans/.test(sql)) return detailed ? { rows: [existing], error: null } : [existing];
      return undefined;
    };
    const id = await tempbanUtil.recordTempban('g1', 'u1', 'mod1', 'r', new Date(Date.now() + 7200e3));
    assert.strictEqual(id, 42, 'must return the live row, not null (null would lie about no auto-unban)');
    const update = dbQueries.find((q) => /UPDATE temp_bans SET expires_at = GREATEST/.test(q.sql));
    assert.ok(update, 'expiry must be extended to the later of the two');
    dbHandler = null;
    dbEnabled = false;
  });
  await check('recordTempban success path still returns the new insert id', async () => {
    dbEnabled = true;
    resetDb();
    dbHandler = (sql, params, detailed) => {
      if (detailed && /INSERT INTO temp_bans/.test(sql)) return { rows: { insertId: 99 }, error: null };
      return undefined;
    };
    const id = await tempbanUtil.recordTempban('g1', 'u1', 'mod1', 'r', new Date(Date.now() + 3600e3));
    assert.strictEqual(id, 99);
    dbHandler = null;
    dbEnabled = false;
  });

  // ==========================================================================
  console.log('L-18: /clear excludes pinned/old and writes a purge_logs row');
  // ==========================================================================
  await check('/clear deletes only recent unpinned messages and audits the clear', async () => {
    dbEnabled = true;
    resetDb();
    const now = Date.now();
    const msgs = new Collection([
      ['m1', { id: 'm1', pinned: false, createdTimestamp: now - 1000, author: { id: 'a1' }, content: 'one' }],
      ['m2', { id: 'm2', pinned: false, createdTimestamp: now - 2000, author: { id: 'a2' }, content: 'two' }],
      ['m3', { id: 'm3', pinned: true, createdTimestamp: now - 3000, author: { id: 'a3' }, content: 'pinned' }],
      ['m4', { id: 'm4', pinned: false, createdTimestamp: now - 15 * 864e5, author: { id: 'a4' }, content: 'old' }],
    ]);
    let bulkDeleted = null;
    const channel = {
      id: 'ch1',
      isTextBased: () => true,
      messages: { fetch: async () => msgs },
      bulkDelete: async (items) => { bulkDeleted = [...items]; return { size: bulkDeleted.length }; },
    };
    const interaction = makeInteraction({
      guild: { id: 'g1' }, channel,
      options: makeOptions({ amount: 100 }),
    });
    await clearCmd.execute(interaction);
    assert.deepStrictEqual(bulkDeleted.map((m) => m.id), ['m1', 'm2']);
    const audit = dbQueries.find((q) => /INSERT INTO purge_logs/.test(q.sql));
    assert.ok(audit, 'expected a purge_logs row');
    assert.strictEqual(audit.params[4], 'clear');
    assert.strictEqual(audit.params[3], 2);
    assert.match(replyText(interaction), /Deleted \*\*2\*\* message/);
    assert.match(replyText(interaction), /pinned/);
    dbEnabled = false;
  });

  // ==========================================================================
  console.log('L-22: /setlevel rejects negatives and never lies about success');
  // ==========================================================================
  await check('/setlevel options carry setMinValue(0)', async () => {
    const opts = setlevelCmd.data.toJSON().options;
    const level = opts.find((o) => o.name === 'level');
    const xp = opts.find((o) => o.name === 'xp');
    assert.strictEqual(level.min_value, 0);
    assert.strictEqual(xp.min_value, 0);
  });
  await check('/setlevel refuses a negative level without touching the DB', async () => {
    dbEnabled = true;
    resetDb();
    const interaction = makeInteraction({
      guildId: 'g1',
      options: makeOptions({ user: { id: 'u1', tag: 'U#1' }, level: -5, xp: null }),
    });
    await setlevelCmd.execute(interaction);
    assert.match(replyText(interaction), /must be 0 or more/);
    assert.strictEqual(dbQueries.filter((q) => /INSERT INTO user_levels/.test(q.sql)).length, 0);
    dbEnabled = false;
  });
  await check('/setlevel refuses a negative XP without touching the DB', async () => {
    dbEnabled = true;
    resetDb();
    const interaction = makeInteraction({
      guildId: 'g1',
      options: makeOptions({ user: { id: 'u1', tag: 'U#1' }, level: null, xp: -3 }),
    });
    await setlevelCmd.execute(interaction);
    assert.match(replyText(interaction), /must be 0 or more/);
    assert.strictEqual(dbQueries.filter((q) => /INSERT INTO user_levels/.test(q.sql)).length, 0);
    dbEnabled = false;
  });
  await check('/setlevel level 5 writes xp 1118 and reports success', async () => {
    dbEnabled = true;
    resetDb();
    const interaction = makeInteraction({
      guildId: 'g1',
      options: makeOptions({ user: { id: 'u1', tag: 'U#1' }, level: 5, xp: null }),
    });
    await setlevelCmd.execute(interaction);
    assert.match(replyText(interaction), /level \*\*5\*\* with \*\*1118\*\* XP/);
    const insert = dbQueries.find((q) => /INSERT INTO user_levels/.test(q.sql));
    assert.ok(insert);
    assert.strictEqual(insert.params[2], 1118);
    dbEnabled = false;
  });
  await check('/setlevel reports failure instead of success when the write fails', async () => {
    dbEnabled = true;
    resetDb();
    dbHandler = (sql) => {
      if (/INSERT INTO user_levels/.test(sql)) return null; // db.query() returns null on failure
      return undefined;
    };
    const interaction = makeInteraction({
      guildId: 'g1',
      options: makeOptions({ user: { id: 'u1', tag: 'U#1' }, level: 5, xp: null }),
    });
    await setlevelCmd.execute(interaction);
    assert.match(replyText(interaction), /Level not set/);
    assert.doesNotMatch(replyText(interaction), /is now level/);
    dbHandler = null;
    dbEnabled = false;
  });

  // ==========================================================================
  console.log('Schema / migration source checks (no live MySQL here)');
  // ==========================================================================
  await check('sql/schema.sql: temp_bans has active_key generated column + uq_temp_bans_active', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'sql/schema.sql'), 'utf8');
    assert.match(src, /uq_temp_bans_active/);
    assert.match(src, /GENERATED ALWAYS AS/);
    assert.match(src, /CONCAT\(guild_id, ':', user_id\)/);
  });
  await check('sql/premium.sql: message_logs.action includes bulk_deleted', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'sql/premium.sql'), 'utf8');
    assert.match(src, /ENUM\('deleted','edited','bulk_deleted'\)/);
  });
  await check('src/utils/database.js: runMigrations calls both new migrations', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/database.js'), 'utf8');
    assert.match(src, /await ensureMessageLogsBulkAction\(dbName\);/);
    assert.match(src, /await ensureTempBansActiveKey\(dbName\);/);
    assert.match(src, /ADD UNIQUE KEY `uq_temp_bans_active`/);
  });

  console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join(', ')}` : ''}`);
  return failures.length;
}

main()
  .then(async (failed) => {
    // Cleanup: the warn/automod tests write src/data/warns.json (did not
    // exist before this run) — remove it so the tree stays clean.
    try {
      if (!warnsExistedBefore && fs.existsSync(WARNS_PATH)) fs.unlinkSync(WARNS_PATH);
    } catch {}
    process.exit(failed ? 1 : 0);
  })
  .catch((err) => {
    console.error('verify script crashed:', err);
    try {
      if (!warnsExistedBefore && fs.existsSync(WARNS_PATH)) fs.unlinkSync(WARNS_PATH);
    } catch {}
    process.exit(2);
  });
