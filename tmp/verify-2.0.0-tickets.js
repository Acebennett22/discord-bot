// Verify 2.0.0 ticket + modmail fixes (H-05, M-07, M-10, M-23, M-24,
// M-25, L-04, L-05, L-08, L-19).
// No live DB / Discord / node_modules: discord.js, config, database,
// transcript, logChannels and transcripts are stubbed in-process; the
// modules under test are the REAL files from src/.
// Usage: node tmp/verify-2.0.0-tickets.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const fs = require('fs');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// ---------------------------------------------------------------- stubs
// Chainable discord.js builder stub that records every method call, so
// tests can read back embed titles/descriptions.
function chainableInstance() {
  const calls = [];
  const inst = { __calls: calls };
  const proxy = new Proxy(inst, {
    get(t, p) {
      if (p in t) return t[p];
      return (...args) => { calls.push([p, args]); return proxy; };
    },
  });
  return proxy;
}
class Chain {
  constructor() { return chainableInstance(); }
}
const discordStub = {
  ActionRowBuilder: Chain,
  ButtonBuilder: Chain,
  ModalBuilder: Chain,
  TextInputBuilder: Chain,
  EmbedBuilder: Chain,
  SlashCommandBuilder: Chain,
  ButtonStyle: { Primary: 1, Secondary: 2, Success: 3, Danger: 4 },
  TextInputStyle: { Short: 1, Paragraph: 2 },
  ChannelType: { GuildText: 0 },
  MessageFlags: { Ephemeral: 64 },
  Events: { InteractionCreate: 'interactionCreate', MessageCreate: 'messageCreate' },
  PermissionsBitField: {
    Flags: {
      Administrator: 'ADMIN', ManageMessages: 'MM', ManageGuild: 'MG',
      ViewChannel: 'VC', SendMessages: 'SM', ReadMessageHistory: 'RMH', ManageChannels: 'MC',
    },
  },
};
function descOf(embed) {
  const c = embed?.__calls?.find(([m]) => m === 'setDescription');
  return c ? c[1][0] : undefined;
}
function titleOf(embed) {
  const c = embed?.__calls?.find(([m]) => m === 'setTitle');
  return c ? c[1][0] : undefined;
}

// In-memory fake MySQL: tables the code under test actually touches.
const tables = {
  tickets: [],
  ticket_ratings: [],
  modmail_threads: [],
  modmail_messages: [],
};
const guildSettingsRows = new Map(); // guildId -> row object
let nextId = { tickets: 1, modmail_threads: 1, ticket_ratings: 1, modmail_messages: 1 };
const transcriptStub = { calls: 0, fail: false };

function fakeQuery(sql, params = []) {
  const p = params;
  // guild_settings (getGuildSettings selects the full column list)
  if (/FROM guild_settings/.test(sql)) {
    const row = guildSettingsRows.get(p[0]);
    return row ? [row] : [];
  }
  if (/SELECT \* FROM tickets WHERE channel_id/.test(sql)) {
    return tables.tickets.filter((t) => t.channel_id === p[0]).sort((a, b) => b.id - a.id).slice(0, 1);
  }
  if (/SELECT \* FROM tickets WHERE guild_id/.test(sql)) {
    return tables.tickets
      .filter((t) => t.guild_id === p[0] && t.user_id === p[1] && (t.status === 'open' || t.status === 'claimed'))
      .sort((a, b) => b.id - a.id).slice(0, 1);
  }
  if (/SELECT guild_id, user_id FROM tickets/.test(sql)) {
    const t = tables.tickets.find((x) => x.id === p[0]);
    return t ? [{ guild_id: t.guild_id, user_id: t.user_id }] : [];
  }
  if (/SELECT COUNT\(\*\) AS n FROM tickets/.test(sql)) {
    return [{ n: tables.tickets.filter((t) => t.guild_id === p[0]).length }];
  }
  if (/INSERT INTO tickets/.test(sql)) {
    const row = {
      id: nextId.tickets++, guild_id: p[0], channel_id: p[1], user_id: p[2],
      subject: p[3], status: 'open', panel_id: p.length > 4 ? p[4] : null,
      claimed_by: null, closed_at: null, transcript_path: null,
    };
    tables.tickets.push(row);
    return { insertId: row.id, affectedRows: 1 };
  }
  if (/UPDATE tickets SET claimed_by/.test(sql)) {
    const t = tables.tickets.find((x) => x.id === p[1]);
    if (t && t.status === 'open') { t.claimed_by = p[0]; t.status = 'claimed'; return { affectedRows: 1 }; }
    return { affectedRows: 0 };
  }
  if (/UPDATE tickets SET status = 'closed'/.test(sql)) {
    const t = tables.tickets.find((x) => x.id === p[0]);
    if (t && (t.status === 'open' || t.status === 'claimed')) {
      t.status = 'closed'; t.closed_at = 'now'; t.transcript_path = null;
      return { affectedRows: 1 };
    }
    return { affectedRows: 0 };
  }
  if (/UPDATE tickets SET transcript_path/.test(sql)) {
    const t = tables.tickets.find((x) => x.id === p[1]);
    if (t) { t.transcript_path = p[0]; return { affectedRows: 1 }; }
    return { affectedRows: 0 };
  }
  if (/INSERT INTO ticket_ratings/.test(sql)) {
    const existing = tables.ticket_ratings.find((r) => r.ticket_id === p[0]);
    if (existing) { existing.rating = p[3]; existing.comment = p[4]; }
    else tables.ticket_ratings.push({ id: nextId.ticket_ratings++, ticket_id: p[0], guild_id: p[1], user_id: p[2], rating: p[3], comment: p[4] });
    return { affectedRows: 1 };
  }
  if (/FROM ticket_panels/.test(sql)) return [];
  if (/SELECT 1 FROM modmail_blocks/.test(sql)) return [];
  if (/SELECT \* FROM modmail_threads WHERE guild_id/.test(sql)) {
    return tables.modmail_threads
      .filter((t) => t.guild_id === p[0] && t.user_id === p[1] && t.status === 'open')
      .sort((a, b) => b.id - a.id).slice(0, 1);
  }
  if (/INSERT INTO modmail_threads/.test(sql)) {
    const row = { id: nextId.modmail_threads++, guild_id: p[0], user_id: p[1], channel_id: p[2], status: 'open' };
    tables.modmail_threads.push(row);
    return { insertId: row.id, affectedRows: 1 };
  }
  if (/SELECT \* FROM modmail_threads WHERE channel_id = \? ORDER BY/.test(sql)) {
    return tables.modmail_threads.filter((t) => t.channel_id === p[0]).sort((a, b) => b.id - a.id).slice(0, 1);
  }
  if (/SELECT \* FROM modmail_threads WHERE channel_id = \? AND status/.test(sql)) {
    return tables.modmail_threads.filter((t) => t.channel_id === p[0] && t.status === 'open').slice(0, 1);
  }
  if (/INSERT INTO modmail_messages/.test(sql)) {
    // SQL: (thread_id, author_id, author_type, content) VALUES (?, ?, 'staff'|'user', ?)
    tables.modmail_messages.push({ id: nextId.modmail_messages++, thread_id: p[0], author_id: p[1], author_type: /'staff'/.test(sql) ? 'staff' : 'user', content: p[2] });
    return { affectedRows: 1 };
  }
  if (/INSERT INTO error_logs/.test(sql)) return { affectedRows: 1 };
  throw new Error(`fakeQuery: unhandled SQL: ${sql}`);
}
const fakeDb = {
  isEnabled: () => true,
  query: async (sql, params) => fakeQuery(sql, params),
  queryDetailed: async (sql, params) => {
    try { return { rows: fakeQuery(sql, params), error: null }; }
    catch (e) { return { rows: null, error: { message: e.message } }; }
  },
};

// Intercept requires of stubbed modules by absolute path.
const intercepts = new Map([
  [path.join(SRC, 'utils', 'database.js'), fakeDb],
  [path.join(SRC, 'utils', 'config.js'), { embedColor: '#5865F2', database: {} }],
  [path.join(SRC, 'utils', 'transcript.js'), {
    generateTranscript: async () => {
      transcriptStub.calls++;
      if (transcriptStub.fail) throw new Error('boom: transcript failed');
      return { filePath: '/tmp/fake-transcript.html', filename: 'fake.html', messageCount: 3 };
    },
  }],
  [path.join(SRC, 'utils', 'logChannels.js'), {
    resolveLogChannel: async () => null,
    fetchLogChannel: async () => null,
    mirrorLogChannel: async () => {},
  }],
  [path.join(SRC, 'utils', 'transcripts.js'), { indexTranscript: async () => {} }],
]);
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'discord.js') return discordStub;
  if (parent?.filename) {
    const resolved = path.resolve(path.dirname(parent.filename), request);
    for (const cand of [resolved, `${resolved}.js`, path.join(resolved, 'index.js')]) {
      if (intercepts.has(cand)) return intercepts.get(cand);
    }
  }
  return origLoad.apply(this, arguments);
};

// ------------------------------------------------------------ real code
const tickets = require(path.join(SRC, 'utils', 'tickets.js'));
const ratings = require(path.join(SRC, 'utils', 'ticketRatings.js'));
const ratingHandler = require(path.join(SRC, 'events', 'ticketRatingInteraction.js'));
const ticketInteraction = require(path.join(SRC, 'events', 'ticketInteraction.js'));
const ticketCloseCmd = require(path.join(SRC, 'commands', 'tickets', 'ticket-close.js'));
const snipeCmd = require(path.join(SRC, 'commands', 'moderation', 'snipe.js'));
const editSnipeCmd = require(path.join(SRC, 'commands', 'moderation', 'editsnipe.js'));
const snipeUtil = require(path.join(SRC, 'utils', 'snipe.js'));
const modmail = require(path.join(SRC, 'utils', 'modmail.js'));
const modmailDm = require(path.join(SRC, 'events', 'modmailDm.js'));
const modmailRelay = require(path.join(SRC, 'events', 'modmailRelay.js'));

// ------------------------------------------------------------ fakes
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
function fakeMember(id, { admin = false, roles = [] } = {}) {
  return {
    id,
    permissions: { has: (flag) => admin && flag === 'ADMIN' },
    roles: { cache: new Map(roles.map((r) => [r, { id: r }])) },
  };
}
function fakeGuild(id, opts = {}) {
  return {
    id,
    name: 'Test Guild',
    roles: { everyone: { id: 'EV' } },
    members: {
      me: { id: 'BOT' },
      fetch: opts.fetchMember || (async () => null),
    },
    channels: {
      cache: new Map(),
      fetch: async () => null,
      create: opts.createChannel || (async () => { throw new Error('unexpected channel create'); }),
    },
  };
}
function fakeTicketChannel(id, guildId, guild) {
  const sent = [];
  return {
    id, guildId, name: `ticket-user-${id}`,
    guild: guild || fakeGuild(guildId),
    permissionOverwrites: { edit: async () => {} },
    send: async (msg) => { sent.push(msg); return msg; },
    delete: async () => {},
    messages: { fetch: async () => new Map() },
    _sent: sent,
  };
}
function fakeInteraction(overrides = {}) {
  const replies = [];
  return {
    user: { id: 'U1', tag: 'user#1' },
    member: fakeMember('U1'),
    guildId: 'G1',
    channelId: 'C1',
    client: { guilds: { cache: new Map(), fetch: async () => null } },
    reply: async (opts) => { replies.push({ kind: 'reply', ...opts }); return opts; },
    editReply: async (opts) => { replies.push({ kind: 'editReply', ...opts }); return opts; },
    deferReply: async () => {},
    showModal: async (m) => { replies.push({ kind: 'showModal', modal: m }); },
    isButton: () => false,
    isModalSubmit: () => false,
    customId: '',
    fields: { getTextInputValue: () => '' },
    options: { getString: () => null, getChannel: () => null },
    memberPermissions: { has: () => true },
    _replies: replies,
    ...overrides,
  };
}
function lastReply(ix) {
  return ix._replies[ix._replies.length - 1];
}

(async () => {
  // ---------------------------------------------------------- H-05
  tables.tickets.push({ id: 1, guild_id: 'G1', channel_id: 'C1', user_id: 'U1', subject: 'help', status: 'closed' });
  const savedCreator = await ratings.saveRating(1, null, 'U1', 5, null);
  check('H-05: DM rating saves with the ticket\'s real guild_id',
    savedCreator === true && tables.ticket_ratings.length === 1 && tables.ticket_ratings[0].guild_id === 'G1',
    `saved=${savedCreator} guild_id=${tables.ticket_ratings[0]?.guild_id}`);
  const savedStranger = await ratings.saveRating(1, null, 'U2', 1, null);
  check('H-05: non-creator rating is rejected',
    savedStranger === false && tables.ticket_ratings.length === 1, `saved=${savedStranger} rows=${tables.ticket_ratings.length}`);
  const savedMissing = await ratings.saveRating(999, null, 'U1', 5, null);
  check('H-05: rating for unknown ticket is rejected', savedMissing === false);

  const ixRateStranger = fakeInteraction({ guildId: null, user: { id: 'U2', tag: 'stranger#2' }, customId: 'trating:1:5', isButton: () => true });
  await ratingHandler.execute(ixRateStranger);
  const r1 = lastReply(ixRateStranger);
  check('H-05: handler does NOT thank a rejected rater',
    r1 && titleOf(r1.embeds[0]).includes("Couldn't save"), `title=${titleOf(r1?.embeds?.[0])}`);
  const ixRateCreator = fakeInteraction({ guildId: null, user: { id: 'U1', tag: 'user#1' }, customId: 'trating:1:4', isButton: () => true });
  await ratingHandler.execute(ixRateCreator);
  const r2 = lastReply(ixRateCreator);
  check('H-05: handler thanks the creator after a real save',
    r2 && titleOf(r2.embeds[0]).includes('Thanks for rating'), `title=${titleOf(r2?.embeds?.[0])}`);

  // ---------------------------------------------------------- M-07
  tables.tickets.push({ id: 10, guild_id: 'G7', channel_id: 'C10', user_id: 'U1', subject: 'double', status: 'open' });
  const ch10 = fakeTicketChannel('C10', 'G7');
  const ixClose = fakeInteraction({ guildId: 'G7', channelId: 'C10', channel: ch10 });
  transcriptStub.calls = 0;
  const [first, second] = await Promise.all([
    tickets.closeTicket(ixClose, ch10, tables.tickets.find((t) => t.id === 10), 'done', { id: 'S1', tag: 'staff#1' }),
    tickets.closeTicket(ixClose, ch10, tables.tickets.find((t) => t.id === 10), 'done', { id: 'S1', tag: 'staff#1' }),
  ]);
  check('M-07: concurrent double-close resolves to exactly one close',
    first.alreadyClosed === false && second.alreadyClosed === true,
    `first.alreadyClosed=${first.alreadyClosed} second.alreadyClosed=${second.alreadyClosed}`);
  check('M-07: transcript generated once, one deletion timer armed',
    transcriptStub.calls === 1 && tickets.pendingDeletions.has('C10'),
    `transcriptCalls=${transcriptStub.calls} timers=${tickets.pendingDeletions.size}`);
  check('M-07: only one in-channel close message sent',
    ch10._sent.filter((m) => titleOf(m.embeds?.[0])?.includes('Ticket closed')).length === 1,
    `closeMsgs=${ch10._sent.filter((m) => titleOf(m.embeds?.[0])?.includes('Ticket closed')).length}`);

  // /ticket-close on an already-closed ticket is a no-op with a clear reply.
  const ixCloseCmd = fakeInteraction({ guildId: 'G7', channelId: 'C10', channel: ch10 });
  await ticketCloseCmd.execute(ixCloseCmd);
  const r3 = lastReply(ixCloseCmd);
  check('M-07: /ticket-close on closed ticket says already closed',
    r3?.kind === 'editReply' && titleOf(r3.embeds[0]).includes('Already closed'));

  // ---------------------------------------------------------- M-10
  tables.tickets.push({ id: 11, guild_id: 'G10', channel_id: 'C11', user_id: 'U1', subject: 'notranscript', status: 'open' });
  const ch11 = fakeTicketChannel('C11', 'G10');
  transcriptStub.calls = 0;
  transcriptStub.fail = true;
  const res10 = await tickets.closeTicket(fakeInteraction({ guildId: 'G10', channelId: 'C11', channel: ch11 }), ch11, tables.tickets.find((t) => t.id === 11), 'done', { id: 'S1', tag: 'staff#1' });
  transcriptStub.fail = false;
  check('M-10: transcript retried once, then reported failed',
    res10.transcriptFailed === true && transcriptStub.calls === 2, `calls=${transcriptStub.calls}`);
  check('M-10: no deletion timer armed when transcript is null',
    !tickets.pendingDeletions.has('C11'), `timers=${[...tickets.pendingDeletions.keys()]}`);
  check('M-10: channel told transcript failed and it will NOT be deleted',
    ch11._sent.some((m) => descOf(m.embeds?.[0])?.includes('will NOT be deleted')),
    ch11._sent.map((m) => descOf(m.embeds?.[0])).join(' | '));

  // ---------------------------------------------------------- L-04
  // Real transcript.js (only this module is loaded un-stubbed here):
  // bypass the require patch so the absolute-path require loads the
  // real file instead of the transcript stub.
  const patchedLoad = Module._load;
  Module._load = origLoad;
  const realTranscript = require(path.join(SRC, 'utils', 'transcript.js'));
  Module._load = patchedLoad;
  const tDir = path.join(ROOT, 'transcripts');
  fs.mkdirSync(tDir, { recursive: true });
  const beforeFiles = new Set(fs.readdirSync(tDir));
  const tChan = {
    id: 'CT', guildId: 'GT', name: 'ticket-user-ct',
    guild: { name: 'Test Guild' },
    messages: { fetch: async () => new Map() },
  };
  const tout = await realTranscript.generateTranscript(tChan, { subject: 'subj', user_id: 'U9' });
  const html = fs.readFileSync(tout.filePath, 'utf8');
  check('L-04: transcript subtitle shows the opener (user_id, not userId)',
    html.includes('Opened by: U9') && !html.includes('Opened by: —'), 'subtitle line present');
  if (!beforeFiles.has(path.basename(tout.filePath))) fs.unlinkSync(tout.filePath);

  // ---------------------------------------------------------- M-23
  snipeUtil.recordDelete({
    guild: {}, channelId: 'CH1',
    author: { id: 'A1', tag: 'victim#1', bot: false, displayAvatarURL: () => 'http://a/x.png' },
    content: 'oops my password = hunter2secret leaked',
    attachments: [],
  });
  const ixSnipe = fakeInteraction({ channel: { id: 'CH1' }, options: { getChannel: () => null, getString: () => null } });
  await snipeCmd.execute(ixSnipe);
  const rS = lastReply(ixSnipe);
  check('M-23: /snipe redacts the secret',
    rS && descOf(rS.embeds[0]).includes('[REDACTED]') && !descOf(rS.embeds[0]).includes('hunter2secret'),
    descOf(rS?.embeds?.[0]));
  check('M-23: /snipe reply is ephemeral', rS?.flags === 64, `flags=${rS?.flags}`);
  snipeUtil.recordEdit(
    { guild: {}, channelId: 'CH1', author: { id: 'A1', tag: 'victim#1', bot: false, displayAvatarURL: () => 'http://a/x.png' }, content: 'api_key = sk-1234567890' },
    { guild: {}, channelId: 'CH1', author: { id: 'A1', tag: 'victim#1', bot: false, displayAvatarURL: () => 'http://a/x.png' }, content: 'fixed typo' },
  );
  const ixEdit = fakeInteraction({ channel: { id: 'CH1' }, options: { getChannel: () => null, getString: () => null } });
  await editSnipeCmd.execute(ixEdit);
  const rE = lastReply(ixEdit);
  check('M-23: /editsnipe redacts before/after and replies ephemerally',
    rE && rE.flags === 64 && descOf(rE.embeds[0]).includes('[REDACTED]') && !descOf(rE.embeds[0]).includes('sk-1234567890'),
    descOf(rE?.embeds?.[0]));

  // ---------------------------------------------------------- M-24
  guildSettingsRows.set('G24', { ticket_support_role_id: 'SUP', modmail_enabled: 1 });
  tables.modmail_threads.push({ id: 1, guild_id: 'G24', user_id: 'U9', channel_id: 'MM1', status: 'open' });
  const dmSends = [];
  const mmClient = { users: { fetch: async () => ({ send: async (m) => { dmSends.push(m); } }) } };
  const mmGuild = fakeGuild('G24');
  const nonStaffMsg = { client: mmClient, guild: mmGuild, guildId: 'G24', channelId: 'MM1', author: { id: 'U5', bot: false }, member: fakeMember('U5'), content: 'hey this is internal', attachments: new Map() };
  const relayedNonStaff = await modmail.relayThreadToDm(mmClient, nonStaffMsg);
  check('M-24: non-support message in a modmail thread is NOT relayed',
    relayedNonStaff === false && dmSends.length === 0, `relayed=${relayedNonStaff} dmSends=${dmSends.length}`);
  const staffMsg = { ...nonStaffMsg, author: { id: 'S1', bot: false }, member: fakeMember('S1', { roles: ['SUP'] }), content: 'hello, how can I help?' };
  const relayedStaff = await modmail.relayThreadToDm(mmClient, staffMsg);
  check('M-24: support-role message IS relayed to the user',
    relayedStaff === true && dmSends.length === 1, `relayed=${relayedStaff} dmSends=${dmSends.length}`);
  const noteMsg = { ...staffMsg, content: '!note user seems upset, handle gently' };
  const relayedNote = await modmail.relayThreadToDm(mmClient, noteMsg);
  check('M-24: "!note" from staff is logged but never relayed',
    relayedNote === true && dmSends.length === 1
    && tables.modmail_messages.some((m) => m.content.includes('handle gently')),
    `dmSends=${dmSends.length} logged=${tables.modmail_messages.length}`);

  // -------------------------------------------------- M-25 + L-19
  guildSettingsRows.set('G25', { ticket_support_role_id: 'SUP', modmail_enabled: 1, modmail_category_id: '' });
  let createdChannels = 0;
  const mmChannelSends = [];
  const mmGuild25 = fakeGuild('G25', {
    fetchMember: async (id) => fakeMember(id),
    createChannel: async (opts) => {
      createdChannels++;
      const ch = fakeTicketChannel(`MM25-${createdChannels}`, 'G25', mmGuild25);
      ch.send = async (m) => { mmChannelSends.push(m); return m; };
      ch.isTextBased = () => true;
      return ch;
    },
  });
  mmGuild25.channels.fetch = async (id) => {
    const row = tables.modmail_threads.find((t) => t.channel_id === id);
    if (!row) return null;
    const ch = fakeTicketChannel(id, 'G25', mmGuild25);
    ch.send = async (m) => { mmChannelSends.push(m); return m; };
    ch.isTextBased = () => true;
    return ch;
  };
  const mmClient25 = {
    guilds: { cache: new Map([['G25', mmGuild25]]) },
    users: { fetch: async () => ({ send: async () => {} }) },
  };
  // L-19: two DMs at once must open exactly ONE thread.
  const dmUser = { id: 'U25', username: 'dmuser', tag: 'dmuser#1', bot: false };
  const mkDm = (content, attachments) => ({
    client: mmClient25, guild: null, author: dmUser, content,
    attachments: new Map((attachments || []).map((a) => [a.id, a])),
  });
  const [h1, h2] = await Promise.all([
    modmail.relayDmToThread(mmClient25, mkDm('first message', [])),
    modmail.relayDmToThread(mmClient25, mkDm('second message', [])),
  ]);
  check('L-19: two simultaneous DMs open exactly one modmail thread',
    h1.handled && h2.handled && createdChannels === 1
    && tables.modmail_threads.filter((t) => t.user_id === 'U25').length === 1,
    `createdChannels=${createdChannels} threads=${tables.modmail_threads.filter((t) => t.user_id === 'U25').length}`);
  // M-25: attachment-only DM passes the gate and forwards the URL.
  const attachOnly = mkDm('', [{ id: 'ATT1', url: 'https://cdn.example.com/shot.png' }]);
  await modmailDm.execute(attachOnly);
  check('M-25: attachment-only DM reaches the thread with its URL',
    mmChannelSends.some((m) => descOf(m.embeds?.[0])?.includes('https://cdn.example.com/shot.png')),
    mmChannelSends.map((m) => descOf(m.embeds?.[0])).join(' | '));
  // M-25 (other direction): attachment-only staff reply passes the gate.
  const dmSends25 = [];
  const mmClient25b = { users: { fetch: async () => ({ send: async (m) => { dmSends25.push(m); } }) } };
  const staffAttachMsg = {
    client: mmClient25b, guild: mmGuild25, guildId: 'G25',
    channelId: tables.modmail_threads.find((t) => t.user_id === 'U25').channel_id,
    author: { id: 'S1', bot: false }, member: fakeMember('S1', { roles: ['SUP'] }),
    content: '', attachments: new Map([['ATT2', { id: 'ATT2', url: 'https://cdn.example.com/reply.png' }]]),
  };
  await modmailRelay.execute(staffAttachMsg);
  check('M-25: attachment-only staff reply reaches the user DM with its URL',
    dmSends25.some((m) => descOf(m.embeds?.[0])?.includes('https://cdn.example.com/reply.png')),
    dmSends25.map((m) => descOf(m.embeds?.[0])).join(' | '));

  // ---------------------------------------------------------- L-05
  tables.tickets.push({ id: 20, guild_id: 'G5', channel_id: 'C5', user_id: 'U5', subject: 'existing', status: 'open' });
  let createdTicketChannels = 0;
  const g5 = fakeGuild('G5', {
    createChannel: async () => {
      createdTicketChannels++;
      const ch = fakeTicketChannel(`CNEW-${createdTicketChannels}`, 'G5', g5);
      ch.send = async () => {};
      return ch;
    },
  });
  const ixCreateDup = fakeInteraction({
    guildId: 'G5', guild: g5, user: { id: 'U5', tag: 'user5#1', username: 'user5' },
    customId: 'ticket_create_modal', isModalSubmit: () => true,
    fields: { getTextInputValue: () => 'another problem' },
  });
  await ticketInteraction.execute(ixCreateDup);
  const rDup = lastReply(ixCreateDup);
  check('L-05: second open ticket is refused and points at the first',
    createdTicketChannels === 0 && rDup?.kind === 'editReply'
    && descOf(rDup.embeds[0]).includes('<#C5>'),
    `created=${createdTicketChannels} desc=${descOf(rDup?.embeds?.[0])}`);
  const ixCreateNew = fakeInteraction({
    guildId: 'G5', guild: g5, user: { id: 'U6', tag: 'user6#1', username: 'user6' },
    customId: 'ticket_create_modal', isModalSubmit: () => true,
    fields: { getTextInputValue: () => 'fresh problem' },
  });
  await ticketInteraction.execute(ixCreateNew);
  check('L-05: a user with no open ticket can still open one',
    createdTicketChannels === 1 && tables.tickets.some((t) => t.user_id === 'U6' && t.status === 'open'),
    `created=${createdTicketChannels}`);

  // ---------------------------------------------------------- L-08
  guildSettingsRows.set('G8', { ticket_support_role_id: 'SUP' });
  tables.tickets.push({ id: 30, guild_id: 'G8', channel_id: 'C30', user_id: 'U1', subject: 'claim', status: 'open' });
  const ixClaimCreator = fakeInteraction({
    guildId: 'G8', channelId: 'C30', customId: 'ticket_claim',
    member: fakeMember('U1'), user: { id: 'U1', tag: 'user#1' },
    isButton: () => true,
  });
  await ticketInteraction.execute(ixClaimCreator);
  const rC1 = lastReply(ixClaimCreator);
  check('L-08: claim button rejects the ticket creator',
    rC1 && titleOf(rC1.embeds[0]).includes('No permission')
    && tables.tickets.find((t) => t.id === 30).status === 'open',
    `title=${titleOf(rC1?.embeds?.[0])}`);
  const ixClaimStaff = fakeInteraction({
    guildId: 'G8', channelId: 'C30', customId: 'ticket_claim',
    member: fakeMember('S1', { roles: ['SUP'] }), user: { id: 'S1', tag: 'staff#1' },
    isButton: () => true,
  });
  await ticketInteraction.execute(ixClaimStaff);
  const rC2 = lastReply(ixClaimStaff);
  const t30 = tables.tickets.find((t) => t.id === 30);
  check('L-08: claim button accepts support staff and claims the ticket',
    rC2 && titleOf(rC2.embeds[0]).includes('Ticket claimed')
    && t30.status === 'claimed' && t30.claimed_by === 'S1',
    `title=${titleOf(rC2?.embeds?.[0])} status=${t30.status}`);
  const ixClaimAgain = fakeInteraction({
    guildId: 'G8', channelId: 'C30', customId: 'ticket_claim',
    member: fakeMember('S2', { roles: ['SUP'] }), user: { id: 'S2', tag: 'staff2#1' },
    isButton: () => true,
  });
  await ticketInteraction.execute(ixClaimAgain);
  const rC3 = lastReply(ixClaimAgain);
  check('L-08: claiming an already-claimed ticket says so (no steal)',
    rC3 && titleOf(rC3.embeds[0]).includes('Already claimed')
    && tables.tickets.find((t) => t.id === 30).claimed_by === 'S1',
    `title=${titleOf(rC3?.embeds?.[0])}`);

  // ---------------------------------------------------------- summary
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  for (const t of tickets.pendingDeletions.values()) clearTimeout(t);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error('VERIFY CRASH:', err);
  process.exit(2);
});
