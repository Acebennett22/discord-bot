require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { normalizeDonateUrl, donateState } = require('../src/utils/donate');
const { commandCatalog } = require('../src/handlers/consolidate');

describe('donateUrl normalization', () => {
  test('absolute http(s) URLs pass through (trimmed)', () => {
    assert.equal(normalizeDonateUrl(' https://ko-fi.com/example '), 'https://ko-fi.com/example');
    assert.equal(normalizeDonateUrl('http://example.com/donate'), 'http://example.com/donate');
    assert.deepEqual(donateState('https://example.com'), { configured: true, url: 'https://example.com' });
  });

  test('unset/invalid reads as not set up, never a broken link', () => {
    for (const bad of ['', '   ', null, undefined, 'ko-fi.com/example', 'YOUR_DONATE_URL', 'javascript:alert(1)', 'ftp://example.com']) {
      assert.equal(normalizeDonateUrl(bad), '', String(bad));
      assert.equal(donateState(bad).configured, false, String(bad));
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

  test('unset config replies not-set-up with no link button; set config adds one', async () => {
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
      assert.match(JSON.stringify(replies[0].embeds[0].toJSON()), /aren't set up yet/);
      assert.ok(!replies[0].components, 'no broken link button when unset');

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
    assert.ok(view.includes("aren't set up yet"));
    for (const partial of ['header.ejs', 'footer.ejs']) {
      const html = fs.readFileSync(path.join(root, 'dashboard/views/partials', partial), 'utf8');
      assert.ok(html.includes('href="/donate"'), partial);
    }
    const example = JSON.parse(fs.readFileSync(path.join(root, 'config.example.json'), 'utf8'));
    assert.equal(example.donateUrl, '');
    assert.ok(example._donateUrlNote.includes('/utility donate'));
  });
});
