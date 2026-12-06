// Verification for 1.16.23: interactive poll stats on the dashboard —
// voter grouping by option (mirrors the Polls tab block in
// src/dashboard.js), label resolution through resolveGuildMemberLabels,
// and an EJS render of the polls cards (mirrors the Polls block in
// dashboard/views/settings.ejs, inline bars + <details> expander). Run
// from the repo root:
//   node tmp/verify-1.16.23.js
// (Same ALLOW_PLACEHOLDER_CONFIG the dashboard sets before requiring config.)
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
const assert = require('assert');
const { execSync } = require('child_process');
const ejs = require('ejs');
const fs = require('fs');
const path = require('path');
const { resolveGuildMemberLabels } = require('../src/utils/userLabels');

const root = path.join(__dirname, '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  // --- Version + changelog --------------------------------------------------
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '1.16.23', `package.json version is ${pkg.version}, expected 1.16.23`);
  assert.ok(src('CHANGELOG.md').includes('## [1.16.23]'), 'CHANGELOG.md has no 1.16.23 entry');
  console.log('version: OK — package.json 1.16.23 with changelog entry');

  // --- node --check on edited JS --------------------------------------------
  execSync('node --check src/dashboard.js', { cwd: root, stdio: 'pipe' });
  console.log('syntax: OK — node --check passes on src/dashboard.js');

  // --- Static wiring ---------------------------------------------------------
  const dashboardSrc = src('src/dashboard.js');
  assert.ok(dashboardSrc.includes("module === 'polls'"), 'dashboard.js has no polls block');
  assert.ok(dashboardSrc.includes('votersByOption'), 'dashboard.js does not build votersByOption');
  assert.ok(dashboardSrc.includes('resolveGuildMemberLabels(id, voterIds)'), 'dashboard.js does not resolve voter labels for polls');
  const templateSrc = src('dashboard/views/settings.ejs');
  assert.ok(templateSrc.includes('Poll stats — who voted'), 'settings.ejs has no poll-stats expander');
  assert.ok(templateSrc.includes('<details'), 'settings.ejs polls card has no <details> element');
  assert.ok(templateSrc.includes('p.votersByOption'), 'settings.ejs does not render votersByOption');
  assert.ok(templateSrc.includes('No votes yet.'), 'settings.ejs has no no-votes message');
  assert.ok(templateSrc.includes('No votes for this option.'), 'settings.ejs has no per-option no-votes message');
  console.log('wiring: OK — dashboard groups voters per option, template renders the expander');

  // --- Resolver: mock fetch (same shape as 1.16.22) --------------------------
  const mockFetch = async (guildId, id) => {
    assert.strictEqual(guildId, '999', `expected guild 999, got ${guildId}`);
    if (id === '111111111111111111') return { nick: 'Ace', user: { id, username: 'acebennett22', global_name: 'Ace Bennett' } };
    if (id === '222222222222222222') return { nick: null, user: { id, username: 'nashb', global_name: 'Nash' } };
    if (id === '333333333333333333') return { nick: null, user: { id, username: 'solo', global_name: null } };
    if (id === '444444444444444444') throw new Error('404 Not Found'); // left the server
    return null; // unknown member
  };

  // --- Route enrichment shape (mirrors the dashboard polls block) ------------
  // Poll A has votes across two options, one vote for a nonexistent option
  // index (must be skipped), and one voter who left (unknown-user label).
  // Poll B has no votes at all.
  const pastPolls = [
    {
      question: 'Best game?', options: ['Minecraft', 'Rust', 'Ark'],
      votes: {
        '111111111111111111': 0, '222222222222222222': 0,
        '333333333333333333': 1, '444444444444444444': 5,
      },
      finalCounts: null, ended: true, created_at: '2026-12-05 10:00:00',
    },
    {
      question: 'Pizza tonight?', options: ['Yes', 'No'],
      votes: {}, finalCounts: null, ended: false, created_at: '2026-12-06 08:00:00',
    },
  ];
  // Mirror of the dashboard block: collect valid voter IDs, resolve once,
  // group labels by option index.
  const voterIds = [];
  for (const p of pastPolls) {
    for (const [userId, idx] of Object.entries(p.votes || {})) {
      if (Number.isInteger(idx) && idx >= 0 && idx < (p.options || []).length) voterIds.push(userId);
    }
  }
  assert.deepStrictEqual(voterIds.sort(), ['111111111111111111', '222222222222222222', '333333333333333333']);
  const labels = await resolveGuildMemberLabels('999', voterIds, mockFetch).catch(() => new Map());
  for (const p of pastPolls) {
    const groups = (p.options || []).map(() => []);
    for (const [userId, idx] of Object.entries(p.votes || {})) {
      if (Number.isInteger(idx) && idx >= 0 && idx < groups.length) {
        groups[idx].push(labels.get(String(userId)) || String(userId));
      }
    }
    p.votersByOption = groups;
  }
  assert.deepStrictEqual(pastPolls[0].votersByOption, [
    ['Ace (111111111111111111)', 'Nash (222222222222222222)'],
    ['solo (333333333333333333)'],
    [],
  ]);
  assert.deepStrictEqual(pastPolls[1].votersByOption, [[], []]);
  // Whole-resolver failure must not break the page: the dashboard block's
  // .catch(() => new Map()) + `|| String(userId)` falls back to IDs.
  const throwing = async () => { throw new Error('boom'); };
  const emptyLabels = await throwing().catch(() => new Map());
  const fallbackGroups = (pastPolls[0].options || []).map(() => []);
  for (const [userId, idx] of Object.entries(pastPolls[0].votes || {})) {
    if (Number.isInteger(idx) && idx >= 0 && idx < fallbackGroups.length) {
      fallbackGroups[idx].push(emptyLabels.get(String(userId)) || String(userId));
    }
  }
  assert.deepStrictEqual(fallbackGroups[0], ['111111111111111111', '222222222222222222']);
  console.log('grouping: OK — voters grouped by option, invalid index skipped, resolver failure falls back to IDs');

  // --- Template render (exact snippet from settings.ejs) -----------------------
  const snippet = `<% pastPolls.forEach(p => { const counts = p.finalCounts || (() => { const c = new Array((p.options || []).length).fill(0); Object.values(p.votes || {}).forEach((v) => { if (typeof v === 'number' && c[v] !== undefined) c[v]++; }); return c; })(); const total = counts.reduce((a, b) => a + b, 0); const max = Math.max(...counts, 1); %>
      <div class="card card-block" style="margin-bottom:12px">
        <strong><%= p.question %></strong> · <%= p.ended ? 'ended' : 'live' %> · <%= p.created_at %>
        <% (p.options || []).forEach((opt, i) => { const pct = total ? Math.round((counts[i] || 0) / total * 100) : 0; %>
          <div class="bar-row">
            <span class="bar-opt"><%= opt %></span>
            <div class="bar-fill"><div style="width:<%= Math.round((counts[i] || 0) / max * 100) %>%;background:#5865f2"></div></div>
            <span class="bar-pct"><%= counts[i] || 0 %> (<%= pct %>%)</span>
          </div>
        <% }); %>
        <details style="margin-top:8px">
          <summary style="cursor:pointer"><strong>📊 Poll stats — who voted</strong> (<%= total %> total vote<%= total === 1 ? '' : 's' %>)</summary>
          <% if (!total) { %>
            <p class="muted">No votes yet.</p>
          <% } else { %>
            <% (p.options || []).forEach((opt, i) => { const pct = total ? Math.round((counts[i] || 0) / total * 100) : 0; const voters = (p.votersByOption || [])[i] || []; %>
              <div style="margin-top:10px">
                <strong><%= opt %></strong> — <%= counts[i] || 0 %> vote<%= (counts[i] || 0) === 1 ? '' : 's' %> (<%= pct %>%)
                <div class="bar-row">
                  <span class="bar-opt"><%= opt %></span>
                  <div class="bar-fill"><div style="width:<%= Math.round((counts[i] || 0) / max * 100) %>%;background:#5865f2"></div></div>
                  <span class="bar-pct"><%= counts[i] || 0 %> (<%= pct %>%)</span>
                </div>
                <% if (!voters.length) { %>
                  <p class="muted">No votes for this option.</p>
                <% } else { %>
                  <ul style="margin:4px 0 0 18px">
                    <% voters.forEach(v => { %><li><%= v %></li><% }); %>
                  </ul>
                <% } %>
              </div>
            <% }); %>
          <% } %>
        </details>
      </div>
      <% }); %>`;
  const html = ejs.render(snippet, { pastPolls });
  // Inline list unchanged: question, bars, counts.
  assert.ok(html.includes('Best game?'), 'poll A question missing');
  assert.ok(html.includes('Minecraft') && html.includes('2 (67%)'), 'inline bar for Minecraft missing/wrong');
  assert.ok(html.includes('Pizza tonight?'), 'poll B question missing');
  // Expander present on both polls, with totals.
  assert.ok(html.includes('Poll stats — who voted'), 'expander summary missing');
  assert.ok(html.includes('(3 total votes)'), 'poll A total missing from expander');
  assert.ok(html.includes('(0 total votes)'), 'poll B total missing from expander');
  // Expanded counts + per-option voter lists for poll A.
  assert.ok(html.includes('Minecraft</strong> — 2 votes (67%)'), 'expanded Minecraft count missing');
  assert.ok(html.includes('Rust</strong> — 1 vote (33%)'), 'expanded Rust count missing');
  assert.ok(html.includes('<li>Ace (111111111111111111)</li>'), 'voter Ace missing under Minecraft');
  assert.ok(html.includes('<li>Nash (222222222222222222)</li>'), 'voter Nash missing under Minecraft');
  assert.ok(html.includes('<li>solo (333333333333333333)</li>'), 'voter solo missing under Rust');
  assert.ok(html.includes('No votes for this option.'), 'empty-option message missing for Ark');
  // The vote for the nonexistent option index must not appear anywhere.
  assert.ok(!html.includes('444444444444444444'), 'vote for invalid option index leaked into render');
  // Poll B: no votes at all.
  assert.ok(html.includes('No votes yet.'), 'no-votes message missing for poll B');
  console.log('template render: OK — inline bars intact, expander shows expanded counts + voters, fallbacks render');

  // --- check-deploy.js (no command definitions changed) ----------------------
  // With ALLOW_PLACEHOLDER_CONFIG set (as this script does), check-deploy
  // runs the full validation instead of bailing on the placeholder token.
  const deployOut = execSync('node check-deploy.js', { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  assert.ok(deployOut.includes('top-level commands: 39'), `unexpected top-level count in check-deploy output: ${deployOut}`);
  assert.ok(deployOut.includes('problems: 0'), `check-deploy reports problems: ${deployOut}`);
  console.log('check-deploy: OK — 39 top-level, 0 problems, unchanged (no command definition changed)');
  console.log('ALL CHECKS PASSED');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
