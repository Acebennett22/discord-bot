// Verification for 2.0.1: timestamp polls vote by reactions + /poll-refresh
// and /poll-edit. Run from the repo root:
//   node tmp/verify-2.0.1.js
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
  assert.strictEqual(pkg.version, '2.0.1', `package.json version is ${pkg.version}, expected 2.0.1`);
  assert.ok(src('CHANGELOG.md').includes('## [2.0.1]'), 'CHANGELOG.md has no 2.0.1 entry');
  assert.ok(src('CHANGELOG.md').includes('Timestamp polls vote by reactions'), 'CHANGELOG.md does not list timestamp polls');
  assert.ok(src('CHANGELOG.md').includes('/poll-refresh') && src('CHANGELOG.md').includes('/poll-edit'), 'CHANGELOG.md does not list poll refresh + edit');
  console.log('version: OK — package.json 2.0.1 with changelog entry covering both features');

  // --- node --check on edited / new JS --------------------------------------
  for (const f of ['src/utils/polls.js', 'src/utils/pollManage.js', 'src/commands/utility/poll.js', 'src/commands/polls/poll-refresh.js', 'src/commands/polls/poll-edit.js', 'src/handlers/consolidate.js', 'check-deploy.js']) {
    execSync(`node --check ${f}`, { cwd: root, stdio: 'pipe' });
  }
  console.log('syntax: OK — node --check passes on all edited/new files');

  // --- Stub the database, then load polls.js --------------------------------
  const db = require('../src/utils/database');
  const table = {
    id: 7, message_id: '1575748714310668290', channel_id: '666', guild_id: 'guild1',
    question: 'When should we play?',
    options: ['Xbox', 'Playstation'],
    votes: {}, final_counts: null, ends_at: null, ended: 0, buttons: 1,
    created_by: '111', created_at: '2026-12-06 00:00:00',
  };
  const inserts = [];
  const sqlLog = [];
  const cloneRow = () => JSON.parse(JSON.stringify(table));
  db.isEnabled = () => true;
  db.query = async (sql, params = []) => {
    sqlLog.push(sql);
    if (/^SELECT/i.test(sql)) return [cloneRow()];
    if (/^INSERT INTO polls/i.test(sql)) { inserts.push({ sql, params }); return []; }
    if (/JSON_SET/i.test(sql)) {
      const m = /\$\."([^"]+)"/.exec(params[1]);
      table.votes[m[1]] = params[2];
      return [];
    }
    if (/JSON_REMOVE/i.test(sql)) {
      const m = /\$\."([^"]+)"/.exec(params[1]);
      delete table.votes[m[1]];
      return [];
    }
    if (/^UPDATE polls SET question/i.test(sql)) {
      table.question = params[0];
      table.options = JSON.parse(params[1]);
      table.buttons = params[2];
      return [];
    }
    if (/^UPDATE polls SET votes = \?/i.test(sql)) { table.votes = JSON.parse(params[0]); return []; }
    if (/^UPDATE polls SET ended = 1/i.test(sql)) { table.ended = 1; return []; }
    if (/^UPDATE polls SET final_counts/i.test(sql)) { table.final_counts = JSON.parse(params[0]); return []; }
    return [];
  };
  const polls = require('../src/utils/polls');
  const { hasTimestampOption, pollEmbed, pollVoteRow, tallyVotes, getPollByMessage, renderPollMessage, endPoll } = polls;

  // --- 1. Timestamp detection ------------------------------------------------
  const yes = [
    '<t:1765413600>', '<t:1765413600:t>', '<t:1765413600:T>', '<t:1765413600:d>',
    '<t:1765413600:D>', '<t:1765413600:f>', '<t:1765413600:F>', '<t:1765413600:R>',
    'Meet at <t:1765413600> and <t:1765417200:R>!',
    'Saturday <t:1765413600:D> works',
  ];
  const no = [
    'Xbox', 'Playstation', 'plain text', '<hello>', '<t:abc>', '<t:>',
    '<t:1234567890:X>', '<t: 123>', '<t:1234567890:R', '<t:12a34>',
  ];
  for (const o of yes) assert.ok(hasTimestampOption([o]), `should detect timestamp in: ${o}`);
  for (const o of no) assert.ok(!hasTimestampOption([o]), `false positive on: ${o}`);
  assert.ok(!hasTimestampOption([]), 'empty option list should not detect a timestamp');
  assert.ok(!hasTimestampOption(['Xbox', 'PC']), 'plain options should not detect a timestamp');
  assert.ok(hasTimestampOption(['Xbox', '<t:1765413600:R>']), 'one timestamp among plain options should flip the poll');
  console.log('detection: OK — all 7 styles, with/without suffix, multiple per option; no false positives');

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
    send: async (payload) => { fakeChannel.sends.push(payload); return {}; },
  });
  fakeChannel.sends = [];
  const fakeClient = (msg) => ({ user: { id: 'bot-id' }, channels: { fetch: async () => fakeChannel(msg) } });

  // --- 2. /poll creation branches ----------------------------------------------
  const pollCmd = require('../src/commands/utility/poll.js');
  const makePollInteraction = (opts) => {
    const sent = makeMsg({ id: '777' });
    const replies = [];
    return {
      interaction: {
        guild: { id: 'guild1' },
        guildId: 'guild1',
        channelId: '666',
        user: { id: '111' },
        client: fakeClient(sent),
        channel: { send: async () => sent },
        options: { getString: (name) => (opts[name] ?? null) },
        reply: async (payload) => { replies.push(payload); return {}; },
      },
      sent,
      replies,
    };
  };
  // 2a. Timestamp options -> reaction poll: buttons=0, setup reactions, no buttons.
  let t = makePollInteraction({ question: 'When?', option1: '<t:1765413600:R>', option2: 'PC', option3: '<t:1765417200:D>' });
  await pollCmd.execute(t.interaction);
  assert.strictEqual(inserts.length, 1, 'timestamp poll did not INSERT');
  assert.strictEqual(inserts[0].params[8], 0, 'timestamp poll INSERT did not store buttons=0');
  assert.deepStrictEqual(t.sent.reacts, ['1️⃣', '2️⃣', '3️⃣'], 'timestamp poll did not add the setup reactions');
  assert.strictEqual(t.sent.edits.length, 0, 'timestamp poll attached buttons it should not have');
  console.log('create (timestamp): OK — buttons=0, 3 setup reactions, no components');

  // 2b. Plain options -> button poll: buttons=1, buttons attached, no reactions.
  inserts.length = 0;
  t = makePollInteraction({ question: 'What do you play on?', option1: 'Xbox', option2: 'PC' });
  await pollCmd.execute(t.interaction);
  assert.strictEqual(inserts.length, 1, 'button poll did not INSERT');
  assert.strictEqual(inserts[0].params[8], 1, 'button poll INSERT did not store buttons=1');
  assert.strictEqual(t.sent.reacts.length, 0, 'button poll added reactions it should not have');
  assert.strictEqual(t.sent.edits.length, 1, 'button poll did not attach its buttons');
  assert.deepStrictEqual(t.sent.edits[0].components[0].toJSON().components.map((b) => b.label), ['Xbox — 0', 'PC — 0'], 'button labels wrong on creation');
  console.log('create (plain): OK — buttons=1, buttons attached, no reactions');

  // --- 3. Reaction vote flow on a timestamp poll (1.17.0 fix intact) -----------
  table.options = ['<t:1765413600:R>', 'PC'];
  table.buttons = 0;
  table.votes = {};
  table.ended = 0;
  const reactMsg = makeMsg();
  const reactClient = fakeClient(reactMsg);
  reactMsg.client = reactClient;
  const { Events } = require('discord.js');
  const reactionHandlers = require('../src/events/pollReactions.js');
  const addHandler = reactionHandlers.find((h) => h.name === Events.MessageReactionAdd);
  const fakeReaction = (emojiName) => ({ partial: false, emoji: { name: emojiName }, message: reactMsg });
  await addHandler.execute(fakeReaction('2️⃣'), { id: '999', bot: false });
  assert.strictEqual(table.votes['999'], 1, 'reaction vote did not save (1.17.0 parse fix regression?)');
  assert.deepStrictEqual(tallyVotes(table.votes, 2), [0, 1], 'tally did not update after the reaction vote');
  const lastEdit = reactMsg.edits[reactMsg.edits.length - 1];
  assert.ok(lastEdit.embeds[0].toJSON().footer.text.includes('React to vote'), 'reaction poll footer did not say "React to vote"');
  assert.ok(!('components' in lastEdit), 'reaction poll refresh attached components');
  assert.ok(lastEdit.embeds[0].toJSON().description.includes('1 vote'), 'embed tally did not move after the reaction vote');
  console.log('reaction vote: OK — vote saved via atomic write, embed tally + "React to vote" footer, no components');

  // --- 4. renderPollMessage ------------------------------------------------------
  // 4a. Button poll: edit carries buttons with fresh counts; bot's leftover
  //     number reaction is removed.
  table.options = ['Xbox', 'PC'];
  table.buttons = 1;
  table.votes = { '111': 0, '222': 1 };
  table.ended = 0;
  let rm = makeMsg();
  rm.reactions.cache.set('1️⃣', { me: true, users: { remove: async (id) => { rm.removedBotReactions.push(id); } } });
  let ok = await renderPollMessage(fakeClient(rm), await getPollByMessage('1575748714310668290'));
  assert.ok(ok, 'renderPollMessage returned false for a button poll');
  let edit = rm.edits[rm.edits.length - 1];
  assert.deepStrictEqual(edit.components[0].toJSON().components.map((b) => b.label), ['Xbox — 1', 'PC — 1'], 'refresh did not re-render buttons with fresh counts');
  assert.deepStrictEqual(rm.removedBotReactions, ['bot-id'], 'button poll did not remove the bot\'s leftover setup reaction');
  console.log('render (button): OK — embed + buttons with fresh counts, leftover bot reaction removed');

  // 4b. Live reaction poll: edit has empty components, missing setup
  //     reactions are re-added.
  table.buttons = 0;
  table.votes = { '111': 0 };
  rm = makeMsg();
  ok = await renderPollMessage(fakeClient(rm), await getPollByMessage('1575748714310668290'));
  assert.ok(ok, 'renderPollMessage returned false for a reaction poll');
  edit = rm.edits[rm.edits.length - 1];
  assert.deepStrictEqual(edit.components, [], 'reaction poll render did not clear components');
  assert.deepStrictEqual(rm.reacts, ['1️⃣', '2️⃣'], 'reaction poll render did not re-add the setup reactions');
  console.log('render (reaction): OK — components cleared, missing setup reactions re-added');

  // 4c. Ended reaction poll: reactions are NOT re-added.
  table.ended = 1;
  rm = makeMsg();
  ok = await renderPollMessage(fakeClient(rm), await getPollByMessage('1575748714310668290'));
  assert.ok(ok, 'renderPollMessage returned false for an ended poll');
  assert.deepStrictEqual(rm.reacts, [], 'ended poll re-armed reactions');
  table.ended = 0;
  console.log('render (ended): OK — ended poll is not re-armed with reactions');

  // --- 5. /poll-refresh and /poll-edit -------------------------------------------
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

  // 5a. Refresh as creator: re-renders from stored data.
  table.options = ['Xbox', 'PC'];
  table.buttons = 1;
  table.votes = { '111': 0, '222': 0, '333': 1 };
  table.ended = 0;
  table.question = 'What do you play on?';
  let m = makeManageInteraction('111', false, { message: '1575748714310668290' });
  await refreshCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('refreshed'), `refresh did not confirm: ${replyTitle(m.replies[0])}`);
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(edit.components[0].toJSON().components.map((b) => b.label), ['Xbox — 2', 'PC — 1'], 'refresh did not render buttons from the stored votes');
  console.log('refresh (creator): OK — embed + buttons re-rendered from stored data');

  // 5b. Refresh denied for a non-creator without Manage Messages.
  m = makeManageInteraction('999', false, { message: '1575748714310668290' });
  await refreshCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('Not your poll'), `non-creator refresh was not denied: ${replyTitle(m.replies[0])}`);
  assert.strictEqual(m.msg.edits.length, 0, 'denied refresh still edited the message');
  console.log('refresh (denied): OK — non-creator without Manage Messages is denied');

  // 5c. Refresh allowed for a non-creator WITH Manage Messages.
  m = makeManageInteraction('999', true, { message: '1575748714310668290' });
  await refreshCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('refreshed'), 'Manage Messages user was denied the refresh');
  console.log('refresh (mod): OK — Manage Messages can refresh');

  // 5d. Edit renames options + question without clearing votes.
  table.votes = { '111': 0, '222': 1 };
  m = makeManageInteraction('111', false, { message: '1575748714310668290', question: 'What do you play on now?', option1: 'Xbox Series X' });
  await editCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('edited'), `edit did not confirm: ${replyTitle(m.replies[0])}`);
  assert.strictEqual(table.question, 'What do you play on now?', 'question was not updated');
  assert.deepStrictEqual(table.options, ['Xbox Series X', 'PC'], 'option text was not renamed');
  assert.deepStrictEqual(table.votes, { '111': 0, '222': 1 }, 'edit cleared votes');
  assert.strictEqual(table.buttons, 1, 'plain edit changed the poll kind');
  console.log('edit (rename): OK — question + option renamed, votes kept, kind unchanged');

  // 5e. Edit refuses a gap (option 4 on a 2-option poll) and a no-op.
  m = makeManageInteraction('111', false, { message: '1575748714310668290', option4: 'Switch' });
  await editCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('Gap'), `gap edit was not refused: ${replyTitle(m.replies[0])}`);
  assert.deepStrictEqual(table.options, ['Xbox Series X', 'PC'], 'refused gap edit still changed the options');
  m = makeManageInteraction('111', false, { message: '1575748714310668290' });
  await editCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('Nothing to change'), 'empty edit was not refused');
  console.log('edit (validation): OK — gap refused, empty edit refused');

  // 5f. Edit can append up to 5 options, but no further.
  table.options = ['A', 'B', 'C', 'D'];
  m = makeManageInteraction('111', false, { message: '1575748714310668290', option5: 'E' });
  await editCmd.execute(m.interaction);
  assert.deepStrictEqual(table.options, ['A', 'B', 'C', 'D', 'E'], 'append at the end did not work');
  m = makeManageInteraction('111', false, { message: '1575748714310668290', option5: 'E2' });
  await editCmd.execute(m.interaction);
  assert.strictEqual(table.options[4], 'E2', 'replacing the 5th option did not work');
  console.log('edit (append): OK — appends at the end up to 5 options');

  // 5g. Edit adding a timestamp converts button -> reaction.
  table.options = ['Xbox', 'PC'];
  table.buttons = 1;
  table.votes = { '111': 0 };
  table.ended = 0;
  m = makeManageInteraction('111', false, { message: '1575748714310668290', option1: '<t:1765413600:R>' });
  await editCmd.execute(m.interaction);
  assert.strictEqual(table.buttons, 0, 'edit did not flip buttons=1 to buttons=0 when a timestamp was added');
  assert.ok(replyDesc(m.replies[0]).includes('reactions'), 'edit confirmation did not mention the switch to reactions');
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(edit.components, [], 'kind switch did not clear the buttons');
  assert.deepStrictEqual(m.msg.reacts, ['1️⃣', '2️⃣'], 'kind switch did not add the number reactions');
  assert.deepStrictEqual(table.votes, { '111': 0 }, 'kind switch cleared votes');
  console.log('edit (button->reaction): OK — flag flipped, buttons cleared, reactions added, votes kept');

  // 5h. Edit removing all timestamps converts reaction -> button.
  table.options = ['<t:1765413600:R>', 'PC'];
  table.buttons = 0;
  table.votes = { '111': 0 };
  m = makeManageInteraction('111', false, { message: '1575748714310668290', option1: 'Xbox' });
  m.msg.reactions.cache.set('1️⃣', { me: true, users: { remove: async (id) => { m.msg.removedBotReactions.push(id); } } });
  await editCmd.execute(m.interaction);
  assert.strictEqual(table.buttons, 1, 'edit did not flip buttons=0 to buttons=1 when timestamps were removed');
  assert.ok(replyDesc(m.replies[0]).includes('buttons'), 'edit confirmation did not mention the switch to buttons');
  edit = m.msg.edits[m.msg.edits.length - 1];
  assert.deepStrictEqual(edit.components[0].toJSON().components.map((b) => b.label), ['Xbox — 1', 'PC — 0'], 'kind switch did not attach buttons with the kept votes');
  assert.deepStrictEqual(m.msg.removedBotReactions, ['bot-id'], 'kind switch did not remove the bot\'s leftover reactions');
  console.log('edit (reaction->button): OK — flag flipped, buttons attached with kept votes, leftover reactions removed');

  // 5i. Edit denied for a non-creator without Manage Messages; ended poll refused.
  m = makeManageInteraction('999', false, { message: '1575748714310668290', option1: 'Nope' });
  await editCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('Not your poll'), 'non-creator edit was not denied');
  table.ended = 1;
  m = makeManageInteraction('111', false, { message: '1575748714310668290', option1: 'Nope' });
  await editCmd.execute(m.interaction);
  assert.ok(replyTitle(m.replies[0]).includes('Poll ended'), 'edit on an ended poll was not refused');
  table.ended = 0;
  console.log('edit (denied/ended): OK — non-creator denied, ended poll refused');

  // --- 6. Sources + consolidation --------------------------------------------------
  const pollCmdSrc = src('src/commands/utility/poll.js');
  assert.ok(/hasTimestampOption\(options\)/.test(pollCmdSrc), '/poll does not call hasTimestampOption');
  assert.ok(/useButtons \? 1 : 0/.test(pollCmdSrc), '/poll INSERT does not store the branched buttons flag');
  assert.ok(!/buttons\) VALUES[\s\S]*, 1\],/.test(pollCmdSrc), '/poll still hardcodes buttons=1');
  const diffNames = execSync('git diff --name-only', { cwd: root, encoding: 'utf8' });
  assert.ok(!diffNames.includes('src/events/pollReactions.js'), 'pollReactions.js was modified — it must stay as-is');
  assert.ok(!diffNames.includes('src/events/pollButtons.js'), 'pollButtons.js was modified — it must stay as-is');
  assert.ok(src('src/handlers/consolidate.js').includes("polls: null"), 'consolidate.js has no polls: null entry');
  assert.ok(src('src/utils/polls.js').includes('hasTimestampOption'), 'polls.js does not export the detector');
  console.log('sources: OK — /poll branches on detection, vote handlers untouched, polls folder standalone');

  // --- 7. check-deploy (two new standalone commands) ------------------------------
  const deployOut = execSync('ALLOW_PLACEHOLDER_CONFIG=1 node check-deploy.js', { cwd: root, encoding: 'utf8' });
  assert.ok(/top-level commands: 41/.test(deployOut), `check-deploy top-level count unexpected: ${deployOut.slice(0, 200)}`);
  assert.ok(/problems: 0/.test(deployOut), `check-deploy found problems: ${deployOut.slice(0, 400)}`);
  console.log('check-deploy: OK — 41 top-level (39 + 2 new standalone), 0 problems');

  console.log('\nAll 2.0.1 checks passed.');
})().catch((err) => {
  console.error(`\nFAIL: ${err.message}`);
  process.exit(1);
});
