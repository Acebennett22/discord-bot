// Verification for 1.17.1: button voting for polls (replacing reactions).
// /poll posts one button per option (label: option + live count); clicking
// votes, moves, or removes the vote; the embed AND the buttons update after
// every vote; votes are written atomically (code-review M-11) via a single
// JSON_SET / JSON_REMOVE statement per vote. Run from the repo root:
//   node tmp/verify-1.17.1.js
// (Same ALLOW_PLACEHOLDER_CONFIG the dashboard sets before requiring config.)
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
const assert = require('assert');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  // --- Version + changelog --------------------------------------------------
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '1.17.1', `package.json version is ${pkg.version}, expected 1.17.1`);
  assert.ok(src('CHANGELOG.md').includes('## [1.17.1]'), 'CHANGELOG.md has no 1.17.1 entry');
  console.log('version: OK — package.json 1.17.1 with changelog entry');

  // --- node --check on edited JS --------------------------------------------
  for (const f of ['src/utils/polls.js', 'src/commands/utility/poll.js', 'src/commands/utility/poll-results.js', 'src/events/pollButtons.js', 'src/utils/database.js']) {
    execSync(`node --check ${f}`, { cwd: root, stdio: 'pipe' });
  }
  console.log('syntax: OK — node --check passes on all edited files');

  // --- Stub the database, then load polls.js --------------------------------
  // polls.js holds the same database module object, so overriding its
  // methods here affects the code under test.
  const db = require('../src/utils/database');
  const table = {
    id: 7, message_id: '555', channel_id: '666', guild_id: 'guild1',
    question: 'Hey yall what do you play on',
    options: ['Xbox', 'Playstation', 'PC'],
    votes: {},
    final_counts: null, ends_at: null, ended: 0, buttons: 1,
    created_by: '111', created_at: '2026-12-06 00:00:00',
  };
  const sqlLog = [];
  let fullWriteUsed = false;
  let selectCount = 0;
  const cloneRow = () => JSON.parse(JSON.stringify(table));
  db.isEnabled = () => true;
  db.query = async (sql, params = []) => {
    sqlLog.push(sql);
    if (/^SELECT/i.test(sql)) { selectCount++; return [cloneRow()]; }
    if (/JSON_SET/i.test(sql)) {
      const m = /\$\."([^"]+)"/.exec(params[1]);
      assert.ok(m, `JSON_SET path did not carry a quoted user id: ${params[1]}`);
      table.votes[m[1]] = params[2];
      return [];
    }
    if (/JSON_REMOVE/i.test(sql)) {
      const m = /\$\."([^"]+)"/.exec(params[1]);
      assert.ok(m, `JSON_REMOVE path did not carry a quoted user id: ${params[1]}`);
      delete table.votes[m[1]];
      return [];
    }
    if (/^UPDATE polls SET votes = \?/i.test(sql)) { fullWriteUsed = true; table.votes = JSON.parse(params[0]); return []; }
    if (/^UPDATE polls SET ended = 1/i.test(sql)) { table.ended = 1; return []; }
    if (/^UPDATE polls SET final_counts/i.test(sql)) { table.final_counts = JSON.parse(params[0]); return []; }
    return [];
  };
  const polls = require('../src/utils/polls');
  const { pollVoteRow, pollEmbed, tallyVotes, getPollByMessage, endPoll } = polls;

  // --- Fake Discord client / message for refreshPollMessage + endPoll -------
  const edits = [];
  const sends = [];
  let removeAllCalled = false;
  const fakeMsg = {
    id: '555',
    edit: async (payload) => { edits.push(payload); return fakeMsg; },
    reactions: { removeAll: async () => { removeAllCalled = true; } },
  };
  const fakeChannel = {
    isTextBased: () => true,
    messages: { fetch: async () => fakeMsg },
    send: async (payload) => { sends.push(payload); return {}; },
  };
  const fakeClient = { channels: { fetch: async () => fakeChannel } };

  // --- 1. Button row builder -------------------------------------------------
  let counts = [0, 0, 0];
  let row = pollVoteRow({ message_id: '555', options: ['Xbox', 'Playstation', 'PC'], ended: false }, counts).toJSON();
  assert.strictEqual(row.components.length, 3, 'row should have one button per option');
  assert.deepStrictEqual(row.components.map((b) => b.label), ['Xbox — 0', 'Playstation — 0', 'PC — 0'], 'labels must be option + live count');
  assert.deepStrictEqual(row.components.map((b) => b.custom_id), ['poll_vote:555:0', 'poll_vote:555:1', 'poll_vote:555:2'], 'customIds must be poll_vote:<messageId>:<idx>');
  assert.ok(row.components.every((b) => b.style === 2), 'all buttons must be Secondary (style 2)');
  assert.ok(row.components.every((b) => b.disabled === false), 'buttons must be enabled while the poll is live');
  // Long option text truncates to Discord's 80-character label limit.
  row = pollVoteRow({ message_id: '555', options: ['A'.repeat(100)], ended: false }, [12]).toJSON();
  assert.ok(row.components[0].label.length <= 80, `long label is ${row.components[0].label.length} chars, over the 80 limit`);
  assert.ok(row.components[0].label.endsWith(' — 12'), 'truncated label must keep the count suffix');
  // Ended polls get disabled buttons.
  row = pollVoteRow({ message_id: '555', options: ['Xbox'], ended: true }, [1]).toJSON();
  assert.strictEqual(row.components[0].disabled, true, 'ended poll buttons must be disabled');
  console.log('row builder: OK — labels with counts, customIds, Secondary, truncation to 80, disabled when ended');

  // --- 2. Button vote flow (drive the real handler) -------------------------
  const handler = require('../src/events/pollButtons.js');
  const replies = [];
  const makeInteraction = (customId, userId) => ({
    isButton: () => true,
    customId,
    user: { id: userId, bot: false },
    guildId: 'guild1',
    client: fakeClient,
    deferred: false,
    replied: false,
    deferReply: async () => { },
    editReply: async (payload) => { replies.push(payload); return {}; },
  });
  // Patch deferReply to mark deferred (the handler checks it on error).
  const deferMark = (i) => { i.deferReply = async () => { i.deferred = true; }; return i; };

  // 2a. First vote: user 999 clicks PC (idx 2).
  let before = { selects: selectCount, sql: sqlLog.length };
  let inter = deferMark(makeInteraction('poll_vote:555:2', '999'));
  await handler.execute(inter);
  assert.strictEqual(table.votes['999'], 2, 'first vote did not land in the table');
  assert.ok(sqlLog.slice(before.sql).some((s) => /JSON_SET/i.test(s)), 'first vote did not use atomic JSON_SET');
  assert.ok(!fullWriteUsed, 'button handler used the read-modify-write saveVotes path');
  assert.ok(selectCount >= before.selects + 2, 'handler did not re-read the poll before refreshing (load + re-read)');
  let lastEdit = edits[edits.length - 1];
  assert.ok(lastEdit.components, 'refresh after vote did not include buttons');
  assert.deepStrictEqual(lastEdit.components[0].toJSON().components.map((b) => b.label), ['Xbox — 0', 'Playstation — 0', 'PC — 1'], 'buttons did not update with the new count');
  assert.ok(lastEdit.embeds[0].toJSON().footer.text.includes('Click a button below to vote'), 'embed footer did not switch to button voting');
  assert.ok(replies[replies.length - 1].embeds[0].toJSON().title.includes('Vote counted'), 'voter did not get a vote-counted confirmation');
  assert.ok(replies[replies.length - 1].embeds[0].toJSON().description.includes('PC'), 'confirmation did not name the option');
  console.log('vote 1: OK — JSON_SET write, re-read, buttons + embed updated, ephemeral confirmation');

  // 2b. Move vote: same user clicks Xbox (idx 0) — PC loses the vote.
  inter = deferMark(makeInteraction('poll_vote:555:0', '999'));
  await handler.execute(inter);
  assert.strictEqual(table.votes['999'], 0, 'moved vote did not land on the new option');
  assert.deepStrictEqual(tallyVotes(table.votes, 3), [1, 0, 0], 'old option kept the vote after the move');
  lastEdit = edits[edits.length - 1];
  assert.deepStrictEqual(lastEdit.components[0].toJSON().components.map((b) => b.label), ['Xbox — 1', 'Playstation — 0', 'PC — 0'], 'buttons did not move the count');
  console.log('vote 2: OK — moving a vote takes it off the old option');

  // 2c. Click the same option again: vote removed via JSON_REMOVE.
  inter = deferMark(makeInteraction('poll_vote:555:0', '999'));
  await handler.execute(inter);
  assert.ok(!('999' in table.votes), 'clicking the same option did not remove the vote');
  assert.ok(sqlLog.some((s) => /JSON_REMOVE/i.test(s)), 'removal did not use atomic JSON_REMOVE');
  assert.deepStrictEqual(tallyVotes(table.votes, 3), [0, 0, 0], 'tally not empty after removal');
  assert.ok(replies[replies.length - 1].embeds[0].toJSON().title.includes('Vote removed'), 'voter did not get a vote-removed confirmation');
  console.log('vote 3: OK — clicking your pick again removes it via JSON_REMOVE');

  // 2d. Ended poll rejects the vote with nothing written.
  table.ended = 1;
  const sqlBefore = sqlLog.length;
  inter = deferMark(makeInteraction('poll_vote:555:1', '999'));
  await handler.execute(inter);
  assert.deepStrictEqual(table.votes, {}, 'ended poll accepted a vote');
  assert.ok(!sqlLog.slice(sqlBefore).some((s) => /JSON_SET|JSON_REMOVE/i.test(s)), 'ended poll still wrote a vote');
  assert.ok(replies[replies.length - 1].embeds[0].toJSON().title.includes('Poll closed'), 'ended poll did not tell the voter it is closed');
  table.ended = 0;
  console.log('ended: OK — ended poll rejects the vote, nothing written');

  // --- 3. endPoll disables the buttons ---------------------------------------
  table.votes = { '111': 0, '222': 2 };
  const pollForEnd = await getPollByMessage('555');
  await endPoll(fakeClient, pollForEnd);
  assert.strictEqual(table.ended, 1, 'endPoll did not mark the poll ended');
  lastEdit = edits[edits.length - 1];
  assert.ok(lastEdit.components[0].toJSON().components.every((b) => b.disabled === true), 'endPoll did not disable the buttons');
  assert.ok(removeAllCalled, 'endPoll skipped reactions.removeAll (still needed for old reaction polls)');
  assert.ok(sends.length >= 1, 'endPoll did not post the results message');
  console.log('endPoll: OK — buttons disabled, reactions cleared, results posted');

  // --- 4. Source checks: command, reaction handler, migration ---------------
  const pollCmd = src('src/commands/utility/poll.js');
  assert.ok(!/\.react\(/.test(pollCmd), '/poll still adds setup reactions');
  assert.ok(!/NUMBER_EMOJIS/.test(pollCmd), '/poll still references NUMBER_EMOJIS');
  assert.ok(/buttons\) VALUES/.test(pollCmd) && /, 1\],/.test(pollCmd), '/poll INSERT does not store buttons=1');
  assert.ok(/pollEmbed\(poll, tallyVotes\(.*\), true\)/.test(pollCmd), '/poll does not render the button footer');
  assert.ok(src('src/commands/utility/poll-results.js').includes('pollEmbed(poll, counts, !!poll.buttons)'), '/poll-results does not pass the button flag to pollEmbed');
  const diffNames = execSync('git diff --name-only', { cwd: root, encoding: 'utf8' });
  assert.ok(!diffNames.includes('src/events/pollReactions.js'), 'pollReactions.js was modified — it must stay as-is for old reaction polls');
  assert.ok(src('sql/premium.sql').includes('buttons TINYINT(1) NOT NULL DEFAULT 0'), 'polls CREATE TABLE has no buttons column');
  assert.ok(src('src/utils/database.js').includes("['polls', 'buttons', 'TINYINT(1) NOT NULL DEFAULT 0']"), 'startup self-heal has no polls.buttons entry');
  console.log('sources: OK — /poll uses buttons, reaction handler untouched, migration in premium.sql + self-heal');

  // --- 5. check-deploy (command surface unchanged) ---------------------------
  // Needs ALLOW_PLACEHOLDER_CONFIG like the dashboard sets: without it the
  // config module exits 1 on the placeholder token before printing.
  const deployOut = execSync('ALLOW_PLACEHOLDER_CONFIG=1 node check-deploy.js', { cwd: root, encoding: 'utf8' });
  assert.ok(/top-level commands: 39/.test(deployOut), `check-deploy top-level count unexpected: ${deployOut.slice(0, 200)}`);
  assert.ok(/problems: 0/.test(deployOut), `check-deploy found problems: ${deployOut.slice(0, 400)}`);
  console.log('check-deploy: OK — 39 top-level, 0 problems, no command definition changed');

  console.log('\nAll 1.17.1 checks passed.');
})().catch((err) => {
  console.error(`\nFAIL: ${err.message}`);
  process.exit(1);
});
