// Verification for 1.17.0: fix poll votes never saving (JSON double-parse).
// mysql2 already parses JSON columns into arrays/objects, so the old blind
// JSON.parse() in getPollByMessage and the dashboard polls normalization
// threw on the parsed value and the catch wiped options/votes to [] / {} —
// every vote was then dropped by the `idx >= options.length` guard. Run
// from the repo root:
//   node tmp/verify-1.17.0.js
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
  assert.strictEqual(pkg.version, '1.17.0', `package.json version is ${pkg.version}, expected 1.17.0`);
  assert.ok(src('CHANGELOG.md').includes('## [1.17.0]'), 'CHANGELOG.md has no 1.17.0 entry');
  console.log('version: OK — package.json 1.17.0 with changelog entry');

  // --- node --check on edited JS --------------------------------------------
  for (const f of ['src/utils/polls.js', 'src/dashboard.js', 'src/events/pollReactions.js']) {
    execSync(`node --check ${f}`, { cwd: root, stdio: 'pipe' });
  }
  console.log('syntax: OK — node --check passes on polls.js, dashboard.js, pollReactions.js');

  // --- Root-cause sanity: the old code really did throw on mysql2-shaped data
  assert.throws(() => JSON.parse(['Xbox', 'Playstation', 'PC']), 'JSON.parse on a parsed array did not throw');
  assert.throws(() => JSON.parse({ '111': 0 }), 'JSON.parse on a parsed object did not throw');
  console.log('root cause: OK — JSON.parse on already-parsed array/object throws, which is what wiped the poll');

  // --- Stub the database, then load polls.js --------------------------------
  // polls.js holds the same database module object, so overriding its
  // methods here affects the code under test.
  const db = require('../src/utils/database');
  let currentRow = null;
  let capturedVotesParam = null;
  db.isEnabled = () => true;
  db.query = async (sql, params) => {
    if (/^SELECT/i.test(sql)) return currentRow ? [currentRow] : [];
    if (/^UPDATE polls SET votes/i.test(sql)) { capturedVotesParam = params[0]; return []; }
    return [];
  };
  const polls = require('../src/utils/polls');
  const { getPollByMessage, saveVotes, tallyVotes, parseJsonArray, parseJsonObject } = polls;

  // --- 1. mysql2 shape: options as a real array, votes as a real object -----
  currentRow = {
    id: 7, message_id: '1575748714310668290', channel_id: '1571439348203786352',
    question: 'Hey yall what do you play on',
    options: ['Xbox', 'Playstation', 'PC'], // mysql2 already parsed
    votes: { '111': 0, '222': 2, '333': 2 }, // mysql2 already parsed
    final_counts: [1, 0, 2],
    ended: 0,
  };
  let poll = await getPollByMessage('1575748714310668290');
  assert.deepStrictEqual(poll.options, ['Xbox', 'Playstation', 'PC'], 'parsed-shape options did not survive');
  assert.deepStrictEqual(poll.votes, { '111': 0, '222': 2, '333': 2 }, 'parsed-shape votes did not survive');
  assert.deepStrictEqual(tallyVotes(poll.votes, poll.options.length), [1, 0, 2], 'tally wrong for parsed-shape poll');
  // The handleVote guard that used to drop every vote (idx >= 0 options):
  assert.ok(0 < poll.options.length && 2 < poll.options.length, 'vote guard would still drop votes');
  // Simulate a new vote for option 0 and confirm the save round-trips it.
  poll.votes['444'] = 0;
  await saveVotes(poll);
  assert.deepStrictEqual(JSON.parse(capturedVotesParam), { '111': 0, '222': 2, '333': 2, '444': 0 }, 'saveVotes lost votes');
  console.log('mysql2 shape: OK — parsed array/object survive, vote guard passes, save round-trips all votes');

  // --- 2. String shape still parses (backwards compatibility) ---------------
  currentRow = {
    id: 8, message_id: '2', channel_id: '3', question: 'Q',
    options: '["A","B"]', votes: '{"111":1}', final_counts: null, ended: 0,
  };
  poll = await getPollByMessage('2');
  assert.deepStrictEqual(poll.options, ['A', 'B'], 'string-shape options did not parse');
  assert.deepStrictEqual(poll.votes, { '111': 1 }, 'string-shape votes did not parse');
  console.log('string shape: OK — JSON-string columns still parse');

  // --- 3. Null / missing shape falls back cleanly ---------------------------
  currentRow = {
    id: 9, message_id: '3', channel_id: '3', question: 'Q',
    options: null, votes: null, final_counts: null, ended: 0,
  };
  poll = await getPollByMessage('3');
  assert.deepStrictEqual(poll.options, [], 'null options did not fall back to []');
  assert.deepStrictEqual(poll.votes, {}, 'null votes did not fall back to {}');
  console.log('null shape: OK — null columns fall back to [] / {}');

  // --- 4. finalCounts helper (dashboard normalization) -----------------------
  assert.deepStrictEqual(parseJsonArray([1, 0, 2], null), [1, 0, 2], 'parsed final_counts did not survive');
  assert.deepStrictEqual(parseJsonArray('[3,1]', null), [3, 1], 'string final_counts did not parse');
  assert.strictEqual(parseJsonArray(null, null), null, 'null final_counts did not stay null');
  assert.deepStrictEqual(parseJsonObject(null), {}, 'parseJsonObject(null) should be {}');
  assert.deepStrictEqual(parseJsonObject('not json'), {}, 'parseJsonObject on garbage should be {}');
  console.log('finalCounts: OK — parsed array survives, string parses, null stays null');

  // --- 5. Dashboard normalization no longer double-parses -------------------
  const dashboardSrc = src('src/dashboard.js');
  assert.ok(!dashboardSrc.includes('JSON.parse(p.options)'), 'dashboard.js still blind-parses p.options');
  assert.ok(!dashboardSrc.includes('JSON.parse(p.votes'), 'dashboard.js still blind-parses p.votes');
  assert.ok(!dashboardSrc.includes('JSON.parse(p.final_counts)'), 'dashboard.js still blind-parses p.final_counts');
  assert.ok(dashboardSrc.includes('p.options = parseJsonArray(p.options)'), 'dashboard.js does not normalize p.options');
  assert.ok(dashboardSrc.includes('p.votes = parseJsonObject(p.votes)'), 'dashboard.js does not normalize p.votes');
  assert.ok(dashboardSrc.includes('parseJsonArray(p.final_counts, null)'), 'dashboard.js does not normalize p.finalCounts');
  console.log('dashboard: OK — polls normalization uses the defensive parsers, no blind JSON.parse left');

  // --- 6. polls.js no longer double-parses, and the vote handler logs -------
  const pollsSrc = src('src/utils/polls.js');
  assert.ok(!pollsSrc.includes('JSON.parse(poll.options)'), 'polls.js still blind-parses poll.options');
  assert.ok(!pollsSrc.includes('JSON.parse(poll.votes)'), 'polls.js still blind-parses poll.votes');
  const reactionsSrc = src('src/events/pollReactions.js');
  assert.ok(reactionsSrc.includes("require('../utils/errorLogger')"), 'pollReactions.js does not require errorLogger');
  assert.ok(reactionsSrc.includes("commandName: 'poll-vote'"), 'pollReactions.js does not log with commandName poll-vote');
  assert.ok(!/} catch \{\}\n\}/.test(reactionsSrc), 'pollReactions.js still has a silent outer catch {}');
  console.log('handler: OK — polls.js fixed, pollReactions.js logs failures as poll-vote instead of swallowing them');

  console.log('\nAll 1.17.0 checks passed.');
})().catch((err) => { console.error('FAIL:', err.message); process.exit(1); });
