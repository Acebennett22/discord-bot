// Verification for 2.0.2: /poll-refresh and /poll-edit re-evaluate the
// button-vs-reaction kind from the poll's current options. Run from the
// repo root:
//   node tmp/verify-2.0.2.js
// (Same ALLOW_PLACEHOLDER_CONFIG the dashboard sets before requiring config.)
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
const assert = require('assert');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { PermissionFlagsBits } = require('discord.js');

const root = path.join(__dirname, '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  // --- Version + changelog --------------------------------------------------
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '2.0.2', `package.json version is ${pkg.version}, expected 2.0.2`);
  assert.ok(src('CHANGELOG.md').includes('## [2.0.2]'), 'CHANGELOG.md has no 2.0.2 entry');
  assert.ok(src('CHANGELOG.md').includes('Poll refresh re-evaluates the poll kind'), 'CHANGELOG.md does not describe the refresh kind fix');
  console.log('version: OK — package.json 2.0.2 with changelog entry');

  // --- node --check on edited JS --------------------------------------------
  for (const f of ['src/utils/polls.js', 'src/commands/polls/poll-refresh.js', 'src/commands/polls/poll-edit.js', 'src/commands/utility/poll.js']) {
    execSync(`node --check ${f}`, { cwd: root, stdio: 'pipe' });
  }
  console.log('syntax: OK — node --check passes on all edited files');

  // --- Stub the database, then load polls.js --------------------------------
  const db = require('../src/utils/database');
  const table = {
    id: 7, message_id: '1575748714310668290', channel_id: '666', guild_id: 'guild1',
    question: 'When should we play?',
    options: ['Xbox', 'Playstation'],
    votes: {}, final_counts: null, ends_at: null, ended: 0, buttons: 1,
    created_by: '111', created_at: '2026-12-06 00:00:00',
  };
  const cloneRow = () => JSON.parse(JSON.stringify(table));
  db.isEnabled = () => true;
  db.query = async (sql, params = []) => {
    if (/^SELECT/i.test(sql)) return [cloneRow()];
    if (/^UPDATE polls SET buttons = \?/i.test(sql)) { table.buttons = params[0]; return []; }
    if (/^UPDATE polls SET question/i.test(sql)) {
      table.question = params[0];
      table.options = JSON.parse(params[1]);
      table.buttons = params[2];
      return [];
    }
    return [];
  };
  const polls = require('../src/utils/polls');
  const { syncPollKind, desiredPollButtons, getPollByMessage } = polls;
  assert.strictEqual(typeof syncPollKind, 'function', 'polls.js does not export syncPollKind');
  assert.strictEqual(desiredPollButtons(['<t:1765413600:R>']), false, 'desiredPollButtons should be false for timestamp options');
  assert.strictEqual(desiredPollButtons(['Xbox', 'PC']), true, 'desiredPollButtons should be true for plain options');

  // --- Fake Discord plumbing --------------------------------------------------
  const makeMsg = (over = {}) => {
    const reactionsCache = new Map();
    const m = {
      id: '1575748714310668290',
      guild: { id: 'guild1' },
      guildId: 'guild1',
      partial: false,
      edits: [],
      reacts: [],
      removedBotReactions: [],
      edit: async (payload) => { m.edits.push(payload); return m; },
      react: async (emoji) => { m.reacts.push(emoji); return {}; },
      reactions: {
        cache: reactionsCache,
        removeAll: async () => { m.removedAll = true; },
      },
      client: null,
      ...over,
    };
    return m;
  };
  const fakeChannel = (msg) => ({
    isTextBased: () => true,
    messages: { fetch: async () => msg },
    send: async () => ({}),
  });
  const fakeClient = (msg) => ({ user: { id: 'bot-id' }, channels: { fetch: async () => fakeChannel(msg) } });

  const refreshCmd = require('../src/commands/polls/poll-refresh.js');
  const editCmd = require('../src/commands/polls/poll-edit.js');
  const makeManageInteraction = (userId, canManage, opts) => {
    const msg = makeMsg();
    const replies = [];
    return {
      interaction: {
        guild: { id: 'guild1' },
        guildId: 'guild1',
        user: { id: userId },
        client: fakeClient(msg),
        memberPermissions: { has: (perm) => (perm === PermissionFlagsBits.ManageMessages ? canManage : false) },
        options: { getString: (name) => (opts[name] ?? null) },
        reply: async (payload) => { replies.push(payload); return {}; },
      },
      msg,
      replies,
    };
  };
  const replyTitle = (r) => r.embeds[0].toJSON().title;
  const replyDesc = (r) => r.embeds[0].toJSON().description || '';
  const buttonLabels = (edit) => edit.components[0].toJSON().components.map((b) => b.label);

  // --- 1. Refresh converts a pre-2.0.1 button poll with timestamps ------------
  // The reported bug: this poll was stored buttons=1 before 2.0.1, and
  // /poll-refresh left it on buttons. Refresh must now flip it.
  table.options = ['<t:1765413600:R>', 'PC'];
  table.buttons = 1;
  table.votes = { '111': 0, '222': 1 };
  table.ended = 0;
  table.question = 'When should we play?';
  let m = makeManageInteraction('111', false, { message: '1575748714310668290' });
  await refreshCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('refreshed'), `refresh did not confirm: ${replyTitle(m.replies[0])}`);
  assert.strictEqual(table.buttons, 0, 'refresh did not flip the stored buttons flag to 0');
  assert.ok(replyDesc(m.replies[0]).includes('reactions'), 'refresh confirmation did not mention the switch to reactions');
  let edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(edit.components, [], 'kind switch did not clear the buttons');
  assert.deepStrictEqual(m.msg.reacts, ['1️⃣', '2️⃣'], 'kind switch did not add the number reactions');
  assert.deepStrictEqual(table.votes, { '111': 0, '222': 1 }, 'kind switch changed votes');
  console.log('refresh (button->reaction): OK — pre-2.0.1 timestamp poll switched, buttons cleared, reactions added, votes kept');

  // --- 2. Refresh leaves a plain button poll alone ----------------------------
  table.options = ['Xbox', 'PC'];
  table.buttons = 1;
  table.votes = { '111': 0, '222': 0, '333': 1 };
  table.ended = 0;
  m = makeManageInteraction('111', false, { message: '1575748714310668290' });
  await refreshCmd.execute(m.interaction);
  assert.strictEqual(table.buttons, 1, 'refresh flipped a plain button poll');
  assert.ok(!replyDesc(m.replies[0]).includes('now votes'), 'refresh claimed a switch that did not happen');
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(buttonLabels(edit), ['Xbox — 2', 'PC — 1'], 'refresh did not render buttons with fresh counts');
  assert.deepStrictEqual(m.msg.reacts, [], 'refresh on a button poll added reactions');
  assert.deepStrictEqual(table.votes, { '111': 0, '222': 0, '333': 1 }, 'refresh changed votes');
  console.log('refresh (button stays): OK — plain button poll unchanged, fresh counts rendered');

  // --- 3. Refresh converts a reaction poll with no timestamps to buttons -------
  table.options = ['Xbox', 'PC'];
  table.buttons = 0;
  table.votes = { '111': 0 };
  table.ended = 0;
  m = makeManageInteraction('111', false, { message: '1575748714310668290' });
  m.msg.reactions.cache.set('1️⃣', { me: true, users: { remove: async (id) => { m.msg.removedBotReactions.push(id); } } });
  await refreshCmd.execute(m.interaction);
  assert.strictEqual(table.buttons, 1, 'refresh did not flip the stored buttons flag to 1');
  assert.ok(replyDesc(m.replies[0]).includes('buttons'), 'refresh confirmation did not mention the switch to buttons');
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(buttonLabels(edit), ['Xbox — 1', 'PC — 0'], 'kind switch did not attach buttons with the kept votes');
  assert.deepStrictEqual(m.msg.removedBotReactions, ['bot-id'], 'kind switch did not remove the bot\'s leftover reactions');
  assert.deepStrictEqual(table.votes, { '111': 0 }, 'kind switch changed votes');
  console.log('refresh (reaction->button): OK — flag flipped, buttons attached with kept votes, leftover reactions removed');

  // --- 4. Refresh leaves a reaction poll with timestamps alone ------------------
  table.options = ['<t:1765413600:R>', 'PC'];
  table.buttons = 0;
  table.votes = { '111': 0 };
  table.ended = 0;
  m = makeManageInteraction('111', false, { message: '1575748714310668290' });
  await refreshCmd.execute(m.interaction);
  assert.strictEqual(table.buttons, 0, 'refresh flipped a timestamp reaction poll');
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(edit.components, [], 'refresh on a reaction poll attached components');
  assert.deepStrictEqual(m.msg.reacts, ['1️⃣', '2️⃣'], 'refresh did not re-add the setup reactions');
  console.log('refresh (reaction stays): OK — timestamp reaction poll unchanged, setup reactions re-added');

  // --- 5. Edit converts a pre-2.0.1 button poll even without a timestamp change
  table.options = ['<t:1765413600:R>', 'PC'];
  table.buttons = 1;
  table.votes = { '111': 0 };
  table.ended = 0;
  table.question = 'When should we play?';
  m = makeManageInteraction('111', false, { message: '1575748714310668290', question: 'When should we play, then?' });
  await editCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('edited'), `edit did not confirm: ${replyTitle(m.replies[0])}`);
  assert.strictEqual(table.buttons, 0, 'edit did not flip the stored buttons flag when the edit left timestamps untouched');
  assert.ok(replyDesc(m.replies[0]).includes('reactions'), 'edit confirmation did not mention the switch to reactions');
  assert.strictEqual(table.question, 'When should we play, then?', 'question was not updated');
  assert.deepStrictEqual(table.votes, { '111': 0 }, 'edit cleared votes');
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(edit.components, [], 'edit kind switch did not clear the buttons');
  assert.deepStrictEqual(m.msg.reacts, ['1️⃣', '2️⃣'], 'edit kind switch did not add the number reactions');
  console.log('edit (no timestamp change): OK — pre-2.0.1 timestamp poll switched on a question-only edit, votes kept');

  // --- 6. Ended poll: re-rendered, never re-armed, kind never switches ---------
  table.options = ['<t:1765413600:R>', 'PC'];
  table.buttons = 1;
  table.votes = { '111': 0, '222': 0 };
  table.ended = 1;
  m = makeManageInteraction('111', false, { message: '1575748714310668290' });
  await refreshCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('refreshed'), `ended refresh did not confirm: ${replyTitle(m.replies[0])}`);
  assert.strictEqual(table.buttons, 1, 'refresh switched the kind of an ended poll');
  assert.deepStrictEqual(m.msg.reacts, [], 'ended poll was re-armed with reactions');
  assert.ok(m.msg.edits.length >= 1, 'ended poll was not re-rendered');
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.strictEqual(edit.components[0].toJSON().components[0].disabled, true, 'ended poll buttons were not disabled on re-render');
  assert.strictEqual(await syncPollKind(await getPollByMessage('1575748714310668290')), false, 'syncPollKind switched an ended poll');
  table.ended = 0;
  console.log('refresh (ended): OK — re-rendered with disabled buttons, no kind switch, no reactions');

  // --- 7. Sources + diff scope --------------------------------------------------
  assert.ok(src('src/commands/polls/poll-refresh.js').includes('syncPollKind'), '/poll-refresh does not call syncPollKind');
  assert.ok(src('src/commands/polls/poll-edit.js').includes('desiredPollButtons'), '/poll-edit does not use desiredPollButtons');
  assert.ok(src('src/commands/utility/poll.js').includes('desiredPollButtons'), '/poll does not use desiredPollButtons');
  const diffNames = execSync('git diff --name-only', { cwd: root, encoding: 'utf8' });
  assert.ok(!diffNames.includes('src/events/pollReactions.js'), 'pollReactions.js was modified — it must stay as-is');
  assert.ok(!diffNames.includes('src/events/pollButtons.js'), 'pollButtons.js was modified — it must stay as-is');
  console.log('sources: OK — refresh/edit/poll share the kind rule, vote handlers untouched');

  // --- 8. check-deploy (no new commands) ----------------------------------------
  const deployOut = execSync('ALLOW_PLACEHOLDER_CONFIG=1 node check-deploy.js', { cwd: root, encoding: 'utf8' });
  assert.ok(/top-level commands: 41/.test(deployOut), `check-deploy top-level count unexpected: ${deployOut.slice(0, 200)}`);
  assert.ok(/problems: 0/.test(deployOut), `check-deploy found problems: ${deployOut.slice(0, 400)}`);
  console.log('check-deploy: OK — 41 top-level (unchanged), 0 problems');

  console.log('\nAll 2.0.2 checks passed.');
})().catch((err) => {
  console.error(`\nFAIL: ${err.message}`);
  process.exit(1);
});
