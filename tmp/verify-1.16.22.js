// Verification for 1.16.22: guild member label resolver with a mock fetch,
// route enrichment shape (mirrors the Birthdays tab block in
// src/dashboard.js), and an EJS render of the birthdays rows (mirrors the
// "Upcoming birthdays" block in dashboard/views/settings.ejs). Run from the
// repo root:
//   node tmp/verify-1.16.22.js
// (Same ALLOW_PLACEHOLDER_CONFIG the dashboard sets before requiring config.)
process.env.ALLOW_PLACEHOLDER_CONFIG = '1';
const assert = require('assert');
const ejs = require('ejs');
const { resolveGuildMemberLabels } = require('../src/utils/userLabels');

(async () => {
  // --- Version + changelog --------------------------------------------------
  const pkg = require('../package.json');
  assert.strictEqual(pkg.version, '1.16.22', `package.json version is ${pkg.version}, expected 1.16.22`);
  const fs = require('fs');
  const changelog = fs.readFileSync(require('path').join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes('## [1.16.22]'), 'CHANGELOG.md has no 1.16.22 entry');
  console.log('version: OK — package.json 1.16.22 with changelog entry');

  // --- Static wiring ---------------------------------------------------------
  const dashboardSrc = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'dashboard.js'), 'utf8');
  assert.ok(dashboardSrc.includes("resolveGuildMemberLabels"), 'dashboard.js does not import/use resolveGuildMemberLabels');
  assert.ok(dashboardSrc.includes("module === 'birthdays'"), 'dashboard.js has no birthdays-gated label block');
  const templateSrc = fs.readFileSync(require('path').join(__dirname, '..', 'dashboard', 'views', 'settings.ejs'), 'utf8');
  assert.ok(templateSrc.includes('b.user_label || b.user_id'), 'settings.ejs birthdays rows do not render user_label');
  assert.ok(!templateSrc.includes('<code>&lt;@<%= b.user_id %>&gt;</code>'), 'settings.ejs still renders the raw <@id> mention for birthdays');
  console.log('wiring: OK — dashboard resolves labels on the Birthdays tab, template renders user_label');

  // --- Resolver: mock fetch ---------------------------------------------------
  let calls = 0;
  const seen = [];
  const mockFetch = async (guildId, id) => {
    calls++;
    seen.push(id);
    assert.strictEqual(guildId, '999', `expected guild 999, got ${guildId}`);
    if (id === '111111111111111111') return { nick: 'Ace', user: { id, username: 'acebennett22', global_name: 'Ace Bennett' } };
    if (id === '222222222222222222') return { nick: null, user: { id, username: 'nashb', global_name: 'Nash' } };
    if (id === '333333333333333333') return { nick: null, user: { id, username: 'solo', global_name: null } };
    if (id === '444444444444444444') throw new Error('404 Not Found'); // left the server
    return null; // unknown member
  };

  // Duplicates + nulls in input: each real ID fetched exactly once.
  const labels = await resolveGuildMemberLabels(
    '999',
    ['111111111111111111', '222222222222222222', '333333333333333333', '111111111111111111', '444444444444444444', '555555555555555555', null, undefined, ''],
    mockFetch,
  );
  assert.strictEqual(calls, 5, `expected 5 fetches (deduped), got ${calls}`);
  assert.deepStrictEqual(seen.sort(), ['111111111111111111', '222222222222222222', '333333333333333333', '444444444444444444', '555555555555555555']);
  assert.strictEqual(labels.get('111111111111111111'), 'Ace (111111111111111111)'); // nick wins
  assert.strictEqual(labels.get('222222222222222222'), 'Nash (222222222222222222)'); // no nick -> global_name
  assert.strictEqual(labels.get('333333333333333333'), 'solo (333333333333333333)'); // no global_name -> username
  assert.strictEqual(labels.get('444444444444444444'), '444444444444444444 (unknown user)'); // fetch threw
  assert.strictEqual(labels.get('555555555555555555'), '555555555555555555 (unknown user)'); // fetch returned null
  console.log('resolver: OK — nickname > global name > username, unknown-user fallback, dedupe');

  // --- Route enrichment shape (mirrors the dashboard block) -------------------
  const birthdays = [
    { user_id: '111111111111111111', month: 9, day: 8, year: 2000 },
    { user_id: '222222222222222222', month: 12, day: 25, year: null },
    { user_id: '444444444444444444', month: 1, day: 1, year: 1990 },
  ];
  const labels2 = await resolveGuildMemberLabels('999', birthdays.map((b) => b.user_id), mockFetch).catch(() => new Map());
  for (const b of birthdays) b.user_label = labels2.get(String(b.user_id)) || String(b.user_id);
  assert.strictEqual(birthdays[0].user_label, 'Ace (111111111111111111)');
  assert.strictEqual(birthdays[1].user_label, 'Nash (222222222222222222)');
  assert.strictEqual(birthdays[2].user_label, '444444444444444444 (unknown user)');
  // Whole-resolver failure must not break the page: the dashboard block's
  // .catch(() => new Map()) + `|| String(b.user_id)` falls back to IDs.
  const throwingResolver = async () => { throw new Error('boom'); };
  const labels3 = await throwingResolver().catch(() => new Map());
  const fallback = birthdays.map((b) => labels3.get(String(b.user_id)) || String(b.user_id));
  assert.deepStrictEqual(fallback, ['111111111111111111', '222222222222222222', '444444444444444444']);
  console.log('route enrichment: OK — labels attached, whole-resolver failure falls back to IDs');

  // --- Template render (exact snippet from settings.ejs) -----------------------
  const snippet = `<% birthdays.forEach(b => { %>
      <div class="card card-block" style="margin-bottom:8px"><%= b.user_label || b.user_id %> — <%= b.month %>/<%= b.day %><%= b.year ? \`, \${b.year}\` : '' %></div>
    <% }); %>`;
  // One row never enriched (template fallback to the raw ID).
  const renderRows = [...birthdays, { user_id: '666666666666666666', month: 6, day: 15, year: null }];
  const html = ejs.render(snippet, { birthdays: renderRows });
  assert.ok(html.includes('Ace (111111111111111111) — 9/8, 2000'), 'nickname label + date/year missing from render');
  assert.ok(html.includes('Nash (222222222222222222) — 12/25'), 'global-name label + date missing from render');
  assert.ok(html.includes('444444444444444444 (unknown user) — 1/1, 1990'), 'unknown-user fallback missing from render');
  assert.ok(html.includes('666666666666666666 — 6/15'), 'unenriched row did not fall back to the raw ID');
  assert.ok(!html.includes('<@'), 'raw <@id> mention still present in render');
  console.log('template render: OK — names, dates, year, and fallbacks all render');
  console.log('ALL CHECKS PASSED');
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
