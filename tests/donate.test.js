require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { DEFAULT_DONATE_URL, normalizeDonateUrl, donateState } = require('../src/utils/donate');
const { commandCatalog } = require('../src/handlers/consolidate');

describe('donateUrl normalization', () => {
  test('absolute http(s) URLs pass through (trimmed)', () => {
    assert.equal(normalizeDonateUrl(' https://ko-fi.com/example '), 'https://ko-fi.com/example');
    assert.equal(normalizeDonateUrl('http://example.com/donate'), 'http://example.com/donate');
    assert.deepEqual(donateState('https://example.com'), { configured: true, url: 'https://example.com', isDefault: false });
  });

  test('unset/invalid falls back to the BNS donate page, never a broken link', () => {
    assert.equal(DEFAULT_DONATE_URL, 'https://blairsvillenetworksolutions.xyz/donate');
    for (const bad of ['', '   ', null, undefined, 'ko-fi.com/example', 'YOUR_DONATE_URL', 'javascript:alert(1)', 'ftp://example.com']) {
      assert.equal(normalizeDonateUrl(bad), '', String(bad));
      assert.deepEqual(donateState(bad), { configured: true, url: DEFAULT_DONATE_URL, isDefault: true }, String(bad));
    }
  });
});

describe('/utility donate command', () => {
  test('consolidates under utility with no doubled name', () => {
    const entry = commandCatalog().find((e) => e.toggleKey === 'donate');
    assert.ok(entry, 'donate in catalog');
    assert.equal(entry.displayName, 'utility donate');
    assert.equal(entry.folder, 'utility');
  });

  test('unset config links the BNS default; set config overrides it', async () => {
    const config = require('../src/utils/config');
    const donate = require('../src/commands/utility/donate');
    const replies = [];
    const interaction = {
      guildId: '111',
      options: {},
      reply: async (payload) => { replies.push(payload); return payload; },
    };
    const original = config.donateUrl;
    try {
      config.donateUrl = '';
      await donate.execute(interaction);
      assert.doesNotMatch(JSON.stringify(replies[0].embeds[0].toJSON()), /aren't set up yet/);
      const defaultRow = replies[0].components[0].toJSON();
      assert.equal(defaultRow.components[0].url, DEFAULT_DONATE_URL);
      assert.equal(defaultRow.components[0].label, 'Donate');

      config.donateUrl = 'https://ko-fi.com/example';
      await donate.execute(interaction);
      const row = replies[1].components[0].toJSON();
      assert.equal(row.components[0].url, 'https://ko-fi.com/example');
      assert.equal(row.components[0].label, 'Donate');
    } finally {
      config.donateUrl = original;
    }
  });

  test('dashboard /donate page + header/footer links are wired', () => {
    const root = path.join(__dirname, '..');
    const dashboard = fs.readFileSync(path.join(root, 'src/dashboard.js'), 'utf8');
    assert.ok(dashboard.includes("app.get('/donate'"));
    const view = fs.readFileSync(path.join(root, 'dashboard/views/donate.ejs'), 'utf8');
    assert.ok(view.includes('centered-page'));
    assert.ok(view.includes('href="<%= donate.url %>"'));
    assert.ok(!view.includes("aren't set up yet"), 'no not-set-up branch');
    for (const partial of ['header.ejs', 'footer.ejs']) {
      const html = fs.readFileSync(path.join(root, 'dashboard/views/partials', partial), 'utf8');
      assert.ok(html.includes('href="/donate"'), partial);
    }
    const example = JSON.parse(fs.readFileSync(path.join(root, 'config.example.json'), 'utf8'));
    assert.equal(example.donateUrl, '');
    assert.ok(example._donateUrlNote.includes('/utility donate'));
    assert.ok(example._donateUrlNote.includes(DEFAULT_DONATE_URL));
  });
});
