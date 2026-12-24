require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { Collection } = require('discord.js');
const { buildConsolidated } = require('../src/handlers/consolidate');
const help = require('../src/commands/utility/help');

// /help claims: every top-level command is listed in exactly one group,
// every listed path resolves to a real subcommand with the same
// description, and pagination stays inside Discord embed limits.
// Converted from tmp/verify-help.js with counts derived, not hardcoded
// (the old script asserted a stale total).
const { topLevel } = buildConsolidated();
const client = { commands: new Collection() };
for (const cmd of topLevel) client.commands.set(cmd.data.name, cmd);
const groups = help.groupsFor(client);
const groupKeys = Object.keys(groups);

describe('/help groups claim every command exactly once', () => {
  test('group count fits the select menu and labels fit Discord limits', () => {
    assert.ok(groupKeys.length <= 25, `${groupKeys.length} groups over select-menu limit`);
    for (const key of groupKeys) {
      assert.ok(groups[key].label.length <= 100, `${key} label`);
      assert.ok((groups[key].blurb || '').length <= 100, `${key} blurb`);
    }
    const menu = help.componentsFor(client, { type: 'home' })[0];
    assert.ok(menu.components[0].options.length <= 25);
  });

  test('every top-level command is claimed by exactly one group', () => {
    const claims = new Map();
    for (const [key, group] of Object.entries(groups)) {
      for (const name of [...group.parents, ...group.standalones, ...group.context]) {
        assert.ok(client.commands.has(name), `group ${key} claims unknown command ${name}`);
        claims.set(name, [...(claims.get(name) || []), key]);
      }
    }
    for (const name of client.commands.keys()) {
      assert.deepEqual(claims.get(name)?.length, 1, `${name} claimed by ${claims.get(name)}`);
    }
  });

  test('countCommands matches an independent leaf count', () => {
    let expected = 0;
    for (const cmd of client.commands.values()) {
      const json = cmd.data.toJSON();
      if ((json.type ?? 1) !== 1) expected += 1;
      else if (cmd.isParent) expected += (json.options || []).length;
      else expected += 1;
    }
    assert.equal(help.countCommands(client), expected);
    const home = help.homeEmbed(client);
    assert.ok(home.data.description.includes(`**${expected} commands**`));
    for (const key of groupKeys) assert.ok(home.data.description.includes(groups[key].label), `home lists ${key}`);
    assert.ok(!home.data.description.includes('**/mod ban**'), 'home lists categories, not commands');
    assert.ok(home.data.description.length <= 4096);
  });
});

describe('/help group pages', () => {
  test('every group is non-empty and paginates within embed limits', () => {
    for (const key of groupKeys) {
      const lines = help.linesForGroup(client, key);
      assert.ok(lines.length >= 1, `group ${key} is empty`);
      const total = help.pageCount(client, key);
      assert.equal(total, Math.max(1, Math.ceil(lines.length / help.PAGE_SIZE)));
      const seen = [];
      for (let page = 0; page < total; page++) {
        const embed = help.groupEmbed(client, key, page);
        const desc = embed.data.description;
        const pageLines = desc === 'No commands in this group.' ? [] : desc.split('\n');
        assert.ok(pageLines.length <= help.PAGE_SIZE, `${key} page ${page + 1} lines`);
        assert.ok(desc.length <= 4096, `${key} page ${page + 1} description ${desc.length}`);
        assert.ok(embed.data.title.includes(`Page ${page + 1}/${total}`));
        seen.push(...pageLines);
      }
      assert.deepEqual(seen, lines, `${key} pages join back to its lines`);
    }
  });

  test('every listed slash path resolves with a matching description', () => {
    const real = new Map(); // "/mod ban" -> description
    for (const cmd of client.commands.values()) {
      const json = cmd.data.toJSON();
      if ((json.type ?? 1) !== 1) {
        real.set(json.name, null);
        continue;
      }
      const subs = (json.options || []).filter((o) => o.type === 1 || o.type === 2);
      if (!subs.length) {
        real.set(`/${json.name}`, json.description);
        continue;
      }
      for (const opt of subs) {
        if (opt.type === 2) {
          for (const inner of opt.options || []) real.set(`/${json.name} ${opt.name} ${inner.name}`, inner.description);
        } else {
          real.set(`/${json.name} ${opt.name}`, opt.description);
        }
      }
    }
    for (const key of groupKeys) {
      for (const line of help.linesForGroup(client, key)) {
        const match = line.match(/^\*\*(.+?)\*\* — (.*)$/);
        assert.ok(match, `unparsable help line in ${key}: ${line}`);
        const [, path, desc] = match;
        if (!path.startsWith('/')) continue; // context-menu entries
        assert.ok(real.has(path), `${key} lists ${path} which does not resolve`);
        assert.equal(real.get(path), desc, `${key} ${path} description mismatch`);
      }
    }
  });

  test('representative listings: moderation, standalones, context menus', () => {
    const moderation = help.linesForGroup(client, 'moderation').join('\n');
    for (const name of ['/mod ban', '/mod kick', '/mod timeout', '/mod warn add', '/mod purge']) {
      assert.ok(moderation.includes(`**${name}**`), `moderation lists ${name}`);
    }
    const other = help.linesForGroup(client, 'other').join('\n');
    assert.ok(other.includes('**Bookmark message**'));
    assert.ok(other.includes('**Translate message**'));
    assert.ok(help.linesForGroup(client, 'giveaways').some((l) => l.startsWith('**/giveaway ')));
    const suggest = help.linesForGroup(client, 'starboard').join('\n');
    assert.ok(suggest.includes('**/suggest server**'));
    assert.ok(suggest.includes('**/suggest feature**'));
  });
});
