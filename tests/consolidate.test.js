require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  buildConsolidated,
  commandCatalog,
  loadFlatCommands,
  parentNameFor,
  stripPrefix,
  subcommandName,
  resolveChild,
} = require('../src/handlers/consolidate');

// The consolidation invariants check-deploy.js enforces at deploy time,
// as tests so they run in CI on every push. Counts are derived from the
// flat command files, never hardcoded — adding a command must not
// require editing this file (same rule as check-deploy.js).
const { topLevel, flatCount, childCount, parentCount } = buildConsolidated();
const catalog = commandCatalog();
const flat = loadFlatCommands();
const byName = new Map(topLevel.map((c) => [c.data.name, c]));
const parents = topLevel.filter((c) => c.isParent);

describe('consolidation catalog invariants', () => {
  test('counts derive from the flat command files', () => {
    assert.equal(flatCount, flat.length);
    assert.equal(catalog.length, flat.length);
    assert.equal(parentCount, parents.length);
    const grouped = catalog.filter((c) => c.parent);
    const standalone = catalog.filter((c) => !c.parent);
    assert.equal(childCount, grouped.length);
    assert.equal(topLevel.length, parentCount + standalone.length);
  });

  test('flat names, toggle keys, and display names are unique', () => {
    for (const key of ['flatName', 'toggleKey', 'displayName']) {
      const values = catalog.map((c) => c[key]);
      assert.equal(new Set(values).size, values.length, `duplicate ${key}`);
    }
  });

  test('top-level names are unique per command type and under Discord caps', () => {
    const seen = new Set();
    let chatInput = 0;
    for (const cmd of topLevel) {
      const json = cmd.data.toJSON();
      const type = json.type ?? 1;
      const key = `${type}:${json.name}`;
      assert.ok(!seen.has(key), `duplicate top-level ${key}`);
      seen.add(key);
      if (type === 1) {
        chatInput++;
        assert.match(json.name, /^[a-z0-9_-]{1,32}$/);
        assert.ok(json.description?.length >= 1 && json.description.length <= 100, `${json.name} description`);
      } else {
        assert.ok(!json.description, `context menu ${json.name} must have no description`);
      }
      assert.ok((json.options?.length || 0) <= 25, `${json.name} over 25 options`);
    }
    assert.ok(chatInput <= 100, `${chatInput} chat-input commands over Discord's 100 global limit`);
  });

  test('every parent is at or under the 25-subcommand cap, guild-only, described', () => {
    for (const parent of parents) {
      const json = parent.data.toJSON();
      assert.ok(
        json.options.length >= 1 && json.options.length <= 25,
        `/${json.name} has ${json.options.length} subcommands`,
      );
      assert.equal(json.dm_permission, false, `/${json.name} must be guild-only`);
      assert.ok(json.description.length >= 1 && json.description.length <= 100);
      const names = json.options.map((o) => o.name);
      assert.equal(new Set(names).size, names.length, `/${json.name} duplicate subcommand names`);
    }
  });

  test('no doubled names: no /parent parent, no parent-prefixed subcommand', () => {
    for (const entry of catalog) {
      const tokens = entry.displayName.split(' ');
      assert.notEqual(tokens[0], tokens[1], `doubled display name: ${entry.displayName}`);
      if (entry.parent && entry.subcommand) {
        assert.notEqual(entry.subcommand, entry.parent, `${entry.flatName} doubles /${entry.parent}`);
      }
    }
    for (const parent of parents) {
      for (const opt of parent.data.toJSON().options) {
        assert.notEqual(opt.name, parent.data.name, `/${parent.data.name} ${opt.name} is doubled`);
      }
    }
  });

  test('option trees respect Discord limits at every level', () => {
    const checkOpts = (opts, where) => {
      const seen = new Set();
      let seenOptional = false;
      for (const o of opts || []) {
        assert.ok(!seen.has(o.name), `duplicate option ${o.name} in ${where}`);
        seen.add(o.name);
        assert.match(o.name, /^[a-z0-9_-]{1,32}$/, `${where} ${o.name}`);
        if (o.description) assert.ok(o.description.length <= 100, `${where} ${o.name} description`);
        assert.ok((o.choices?.length || 0) <= 25, `${where} ${o.name} choices`);
        assert.ok((o.options?.length || 0) <= 25, `${where} ${o.name} options`);
        if (o.type === 1 || o.type === 2) {
          checkOpts(o.options, `${where} ${o.name}`);
          continue;
        }
        if (o.required) assert.ok(!seenOptional, `required after optional: ${where} ${o.name}`);
        else seenOptional = true;
      }
    };
    for (const cmd of topLevel) checkOpts(cmd.data.toJSON().options, `/${cmd.data.name}`);
  });

  test('every catalog entry is reachable through its parent (or standalone)', () => {
    for (const entry of catalog) {
      if (!entry.parent) {
        assert.ok(byName.has(entry.flatName), `standalone ${entry.flatName} missing top-level`);
        continue;
      }
      const parent = byName.get(entry.parent);
      assert.ok(parent?.isParent, `${entry.flatName}: parent /${entry.parent} missing`);
      if (entry.subcommand === '') {
        // Lifted child (birthday/tempvc): its subcommands sit at parent
        // level, each routing back to this flat command.
        const lifted = [...parent.children.values()].filter((c) => c.flatName === entry.flatName);
        assert.ok(lifted.length >= 1, `${entry.flatName} lifted subcommands missing`);
      } else {
        assert.equal(
          parent.children.get(entry.subcommand)?.flatName,
          entry.flatName,
          `/${entry.parent} ${entry.subcommand} should route to ${entry.flatName}`,
        );
      }
    }
  });

  test('every parent child routes to a catalog entry', () => {
    const flatNames = new Set(catalog.map((c) => c.flatName));
    for (const parent of parents) {
      for (const [sub, child] of parent.children) {
        assert.ok(flatNames.has(child.flatName), `/${parent.data.name} ${sub} -> unknown ${child.flatName}`);
        assert.equal(typeof child.module.execute, 'function');
      }
    }
  });
});

describe('parentNameFor / stripPrefix / subcommandName', () => {
  test('folder mapping, utility split, standalone folders', () => {
    assert.equal(parentNameFor('moderation', 'ban'), 'mod');
    assert.equal(parentNameFor('suggestions', 'suggest'), 'suggest');
    assert.equal(parentNameFor('utility', 'afk'), 'tools'); // UTILITY_TOOLS
    assert.equal(parentNameFor('utility', 'help'), 'utility');
    assert.equal(parentNameFor('giveaways', 'giveaway'), null);
    assert.equal(parentNameFor('admin', 'serverbackup'), null);
  });

  test('unknown folder is a hard error naming the folder', () => {
    assert.throws(() => parentNameFor('no-such-folder', 'x'), /no-such-folder/);
  });

  test('stripPrefix cuts parent prefixes, keeps unrelated names whole', () => {
    assert.equal(stripPrefix('reactionroles-setup', 'reactionroles'), 'setup');
    assert.equal(stripPrefix('applications-apply', 'application'), 'apply');
    // 'suggestions-setup' shares no hyphen prefix with 'suggest' — the
    // SUBCOMMAND_RENAMES table handles it (asserted below).
    assert.equal(stripPrefix('suggestions-setup', 'suggest'), 'suggestions-setup');
    assert.equal(stripPrefix('ban', 'mod'), 'ban');
    assert.equal(stripPrefix('birthday', 'birthday'), '');
  });

  test('subcommandName de-doubles via renames and lifting', () => {
    assert.equal(subcommandName('suggest', 'suggest', false), 'server');
    assert.equal(subcommandName('suggestions-setup', 'suggest', false), 'setup');
    assert.equal(subcommandName('weather', 'weather', false), 'current');
    assert.equal(subcommandName('birthday', 'birthday', true), ''); // lifted
    assert.equal(subcommandName('ban', 'mod', false), 'ban');
  });
});

describe('command routing (parent -> child lookup)', () => {
  const interactionFor = (group, sub) => ({
    options: {
      getSubcommandGroup: () => group,
      getSubcommand: () => sub,
    },
  });

  // Representative paths: plain, renamed, grouped, lifted, split parent.
  const cases = [
    ['mod', null, 'ban', 'ban'],
    ['mod', 'warn', 'add', 'warn'], // grouped child: group key wins
    ['suggest', null, 'server', 'suggest'],
    ['suggest', null, 'feature', 'suggest-feature'],
    ['suggest', null, 'setup', 'suggestions-setup'],
    ['birthday', null, 'set', 'birthday'], // lifted subcommand
    ['weather', null, 'current', 'weather'],
    ['tools', null, 'afk', 'afk'],
    ['utility', null, 'help', 'help'],
    ['music', null, 'play', 'play'],
  ];
  for (const [parent, group, sub, flatName] of cases) {
    test(`/${parent} ${group ? `${group} ` : ''}${sub} -> ${flatName}`, () => {
      const child = resolveChild(byName.get(parent), interactionFor(group, sub));
      assert.equal(child?.flatName, flatName);
    });
  }

  test('unknown subcommand and standalone commands resolve to null', () => {
    assert.equal(resolveChild(byName.get('mod'), interactionFor(null, 'no-such-sub')), null);
    assert.equal(resolveChild(byName.get('giveaway'), interactionFor(null, 'start')), null);
    assert.equal(resolveChild(null, interactionFor(null, 'ban')), null);
    assert.equal(resolveChild(byName.get('mod'), interactionFor(null, null)), null);
  });

  test('parent execute dispatches to the child module', async () => {
    const parent = byName.get('suggest');
    const child = parent.children.get('server');
    const original = child.module.execute;
    let received = null;
    child.module.execute = async (interaction) => {
      received = interaction;
      return 'dispatched';
    };
    try {
      const interaction = {
        guildId: '123',
        guild: { id: '123' },
        user: { id: '456' },
        memberPermissions: { has: () => true },
        options: { getSubcommandGroup: () => null, getSubcommand: () => 'server' },
        reply: async () => {
          throw new Error('router should not reply');
        },
      };
      assert.equal(await parent.execute(interaction), 'dispatched');
      assert.equal(received, interaction);
    } finally {
      child.module.execute = original;
    }
  });

  test('parent execute rejects unknown subcommands, DMs, and missing permissions', async () => {
    const replies = [];
    const base = {
      guildId: '123',
      guild: { id: '123' },
      user: { id: '456' },
      memberPermissions: { has: () => false },
      reply: async (opts) => {
        replies.push(opts);
        return opts;
      },
      // The router arms reply auto-delete for in-scope commands, which
      // wraps these three methods — they must exist on the fake.
      deferReply: async () => {},
      editReply: async () => {},
    };
    const withSub = (sub) => ({
      ...base,
      options: { getSubcommandGroup: () => null, getSubcommand: () => sub },
    });

    await byName.get('mod').execute(withSub('no-such-sub'));
    assert.match(replies.at(-1).embeds[0].data.title, /Unknown subcommand/);

    await byName.get('mod').execute({ ...withSub('ban'), guild: null, guildId: null });
    assert.match(replies.at(-1).embeds[0].data.title, /Server only/);

    // /mod ban needs Ban Members (perms 4); memberPermissions.has -> false.
    await byName.get('mod').execute(withSub('ban'));
    assert.match(replies.at(-1).embeds[0].data.title, /Missing permissions/);
  });
});
