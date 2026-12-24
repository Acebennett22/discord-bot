require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  STEPS,
  STEP_IDS,
  SUMMARY,
  emptyState,
  normalizeState,
  pendingSteps,
  progress,
  applyAction,
  summaryRows,
  buildStepPatch,
  buildFeatureChanges,
  featureStatesFromRows,
  wizardUrl,
} = require('../src/utils/setupWizard');
const { DEFAULTS } = require('../src/utils/guildSettings');
const { FEATURES } = require('../src/utils/featureToggles');

const CTX = {
  guildId: '111111111111111111',
  channels: [
    { id: '200000000000000001', type: 0 },
    { id: '200000000000000002', type: 0 },
    { id: '200000000000000003', type: 4 },
    { id: '200000000000000004', type: 2 },
  ],
  roles: [{ id: '111111111111111111' }, { id: '300000000000000001' }],
};
const TEXT = '200000000000000001';
const TEXT2 = '200000000000000002';
const CATEGORY = '200000000000000003';
const ROLE = '300000000000000001';

describe('wizard steps', () => {
  test('the 12 steps in Ace order, each with a tweak module', () => {
    assert.deepEqual(STEP_IDS, [
      'welcome', 'logging', 'automod', 'tickets', 'leveling', 'reactionroles',
      'suggestions', 'birthdays', 'starboard', 'tempvc', 'verification', 'features',
    ]);
    for (const step of STEPS) {
      assert.ok(step.title && step.blurb.length > 40, step.id);
      assert.ok(step.module, step.id);
    }
  });

  test('every guild-source field key is a real guildSettings key (no parallel storage)', () => {
    for (const step of STEPS) {
      for (const field of step.fields) {
        if (field.source === 'guild') {
          assert.ok(field.key in DEFAULTS, `${step.id}.${field.key} not in guildSettings DEFAULTS`);
        }
      }
    }
  });

  test('premium/automod/log field keys match their existing save paths', () => {
    // Keys the dashboard premium endpoint accepts (src/dashboard.js).
    const premiumKeys = ['starboardChannelId', 'starboardThreshold', 'starboardEmoji', 'modlogChannelId'];
    // Keys the dashboard automod endpoint accepts.
    const automodKeys = ['enabled', 'spamMaxMessages', 'spamWindowSeconds', 'spamAction', 'blockLinks', 'blockInvites', 'logChannelId'];
    for (const step of STEPS) {
      for (const field of step.fields) {
        if (field.source === 'premium') assert.ok(premiumKeys.includes(field.key), field.key);
        if (field.source === 'automod') assert.ok(automodKeys.includes(field.key), field.key);
        if (field.source === 'log') assert.equal(field.key, 'masterChannelId');
      }
    }
  });
});

describe('wizard state transitions', () => {
  test('fresh state starts on welcome, nothing settled, not complete', () => {
    const s = emptyState();
    assert.equal(s.currentStep, 'welcome');
    assert.deepEqual(pendingSteps(s), STEP_IDS);
    assert.deepEqual(progress(s), { settled: 0, total: 12, percent: 0 });
    assert.equal(s.setupComplete, false);
  });

  test('save settles the step and advances; last step goes to summary', () => {
    let s = emptyState();
    for (const id of STEP_IDS) {
      const r = applyAction(s, id, 'save');
      s = r.state;
      assert.ok(s.done.includes(id));
      assert.ok(!s.skipped.includes(id));
    }
    assert.equal(s.currentStep, SUMMARY);
    assert.deepEqual(progress(s), { settled: 12, total: 12, percent: 100 });
  });

  test('skip settles as skipped and advances (resume point moves on)', () => {
    const r = applyAction(emptyState(), 'welcome', 'skip');
    assert.deepEqual(r.state.skipped, ['welcome']);
    assert.deepEqual(r.state.done, []);
    assert.equal(r.next, 'logging');
    assert.equal(r.state.currentStep, 'logging');
  });

  test('re-saving a skipped step moves it to done, and vice versa', () => {
    let s = applyAction(emptyState(), 'welcome', 'skip').state;
    s = applyAction(s, 'welcome', 'save').state;
    assert.deepEqual(s.done, ['welcome']);
    assert.deepEqual(s.skipped, []);
    s = applyAction(s, 'welcome', 'skip').state;
    assert.deepEqual(s.done, []);
    assert.deepEqual(s.skipped, ['welcome']);
  });

  test('back moves without settling; back from summary is the last step', () => {
    let s = applyAction(emptyState(), 'welcome', 'save').state;
    const r = applyAction(s, 'logging', 'back');
    assert.equal(r.next, 'welcome');
    assert.deepEqual(r.state.done, ['welcome']);
    assert.equal(applyAction(s, SUMMARY, 'back').next, 'features');
    assert.equal(applyAction(s, 'welcome', 'back').next, 'welcome');
  });

  test('goto jumps without settling (sidebar / resume)', () => {
    const r = applyAction(emptyState(), 'starboard', 'goto');
    assert.equal(r.state.currentStep, 'starboard');
    assert.deepEqual(r.state.done, []);
    assert.ok(applyAction(emptyState(), 'nope', 'goto').error);
  });

  test('finish is refused while steps are pending, naming them', () => {
    let s = applyAction(emptyState(), 'welcome', 'save').state;
    const r = applyAction(s, SUMMARY, 'finish', '42');
    assert.match(r.error, /Logging & modlog/);
    assert.equal(r.state.setupComplete, false);
  });

  test('finish marks setup-complete with actor; restart keeps the flag', () => {
    let s = emptyState();
    for (const id of STEP_IDS) s = applyAction(s, id, id === 'tempvc' ? 'skip' : 'save').state;
    const done = applyAction(s, SUMMARY, 'finish', '42');
    assert.equal(done.state.setupComplete, true);
    assert.equal(done.state.completedBy, '42');
    assert.ok(done.state.completedAt);
    const rerun = applyAction(done.state, SUMMARY, 'restart');
    assert.equal(rerun.next, 'welcome');
    assert.deepEqual(rerun.state.done, []);
    assert.deepEqual(rerun.state.skipped, []);
    assert.equal(rerun.state.setupComplete, true, 'abandoning a re-run must not un-complete the guild');
  });

  test('transitions never mutate the input state', () => {
    const s = emptyState();
    applyAction(s, 'welcome', 'save');
    assert.deepEqual(s, emptyState());
  });

  test('normalizeState survives garbage rows', () => {
    assert.deepEqual(normalizeState(null), emptyState());
    const s = normalizeState({
      currentStep: 'bogus',
      done: ['welcome', 'welcome', 'nope'],
      skipped: ['welcome', 'tickets'],
      setupComplete: 1,
    });
    assert.equal(s.currentStep, 'welcome');
    assert.deepEqual(s.done, ['welcome']);
    assert.deepEqual(s.skipped, ['tickets'], 'done wins over skipped, dupes/unknown dropped');
    assert.equal(s.setupComplete, true);
  });

  test('summary rows report done/skipped/pending with tweak modules', () => {
    let s = applyAction(emptyState(), 'welcome', 'save').state;
    s = applyAction(s, 'logging', 'skip').state;
    const rows = summaryRows(s);
    assert.equal(rows.length, 12);
    assert.equal(rows[0].status, 'done');
    assert.equal(rows[1].status, 'skipped');
    assert.equal(rows[2].status, 'pending');
    assert.equal(rows[1].module, 'logs');
  });
});

describe('step form -> settings patches', () => {
  test('welcome writes the exact guildSettings keys the Welcome tab saves', () => {
    const r = buildStepPatch('welcome', {
      welcomeEnabled: 'true', welcomeChannelId: TEXT, welcomeMessage: 'Hi {user}',
      goodbyeChannelId: TEXT2, goodbyeMessage: 'Bye',
    }, CTX);
    assert.equal(r.ok, true, r.errors.join(' '));
    assert.deepEqual(r.patches, {
      guild: {
        welcomeEnabled: true, welcomeChannelId: TEXT, welcomeMessage: 'Hi {user}',
        goodbyeEnabled: false, goodbyeChannelId: TEXT2, goodbyeMessage: 'Bye',
      },
    });
  });

  test('welcome on with no channel is refused instead of half-saved', () => {
    const r = buildStepPatch('welcome', { welcomeEnabled: 'true', welcomeChannelId: '' }, CTX);
    assert.equal(r.ok, false);
    assert.match(r.errors.join(' '), /no welcome channel/);
  });

  test('logging writes log master + premium modlog (the Log Channels / Moderation keys)', () => {
    const r = buildStepPatch('logging', { masterChannelId: TEXT, modlogChannelId: TEXT2 }, CTX);
    assert.equal(r.ok, true, r.errors.join(' '));
    assert.deepEqual(r.patches, {
      log: { masterChannelId: TEXT },
      premium: { modlogChannelId: TEXT2 },
    });
  });

  test('automod writes the automod endpoint keys, toggles as booleans', () => {
    const r = buildStepPatch('automod', {
      enabled: 'true', blockInvites: 'true', spamAction: 'delete_warn',
      spamMaxMessages: '5', spamWindowSeconds: '5', logChannelId: '',
    }, CTX);
    assert.equal(r.ok, true, r.errors.join(' '));
    assert.deepEqual(r.patches.automod, {
      enabled: true, blockInvites: true, blockLinks: false,
      spamAction: 'delete_warn', spamMaxMessages: 5, spamWindowSeconds: 5, logChannelId: '',
    });
  });

  test('tickets/leveling/suggestions/birthdays/starboard/verification keys', () => {
    assert.deepEqual(
      buildStepPatch('tickets', { ticketCategoryId: CATEGORY, ticketSupportRoleId: ROLE, ticketLogChannelId: TEXT }, CTX).patches.guild,
      { ticketCategoryId: CATEGORY, ticketSupportRoleId: ROLE, ticketLogChannelId: TEXT },
    );
    const leveling = buildStepPatch('leveling', { levelUpMessages: 'true', levelupChannelId: TEXT, voiceXpPerMinute: '' }, CTX);
    assert.deepEqual(leveling.patches.guild, { levelUpMessages: true, levelupChannelId: TEXT },
      'blank optionalInt leaves the setting unchanged');
    assert.deepEqual(
      buildStepPatch('suggestions', { suggestionChannelId: TEXT }, CTX).patches.guild,
      { suggestionChannelId: TEXT },
    );
    assert.deepEqual(
      buildStepPatch('birthdays', { birthdayChannelId: TEXT, birthdayAnnounceHour: '9', birthdayRoleId: ROLE }, CTX).patches.guild,
      { birthdayChannelId: TEXT, birthdayAnnounceHour: 9, birthdayRoleId: ROLE },
    );
    assert.deepEqual(
      buildStepPatch('starboard', { starboardChannelId: TEXT, starboardThreshold: '3', starboardEmoji: '⭐' }, CTX).patches.premium,
      { starboardChannelId: TEXT, starboardThreshold: 3, starboardEmoji: '⭐' },
    );
    assert.deepEqual(
      buildStepPatch('verification', {
        verificationEnabled: 'true', verificationChannelId: TEXT, verificationRoleId: ROLE, verificationMode: 'captcha',
      }, CTX).patches.guild,
      { verificationEnabled: true, verificationChannelId: TEXT, verificationRoleId: ROLE, verificationMode: 'captcha' },
    );
  });

  test('verification on without channel/role is refused', () => {
    const r = buildStepPatch('verification', { verificationEnabled: 'true', verificationMode: 'button' }, CTX);
    assert.equal(r.ok, false);
    assert.match(r.errors.join(' '), /no verification channel/);
    assert.match(r.errors.join(' '), /no role is picked/);
  });

  test('unknown channel/role ids and wrong channel types are errors, never dropped', () => {
    const bad = buildStepPatch('suggestions', { suggestionChannelId: '999999999999999999' }, CTX);
    assert.equal(bad.ok, false);
    const wrongType = buildStepPatch('tickets', { ticketCategoryId: TEXT }, CTX);
    assert.equal(wrongType.ok, false, 'a text channel is not a ticket category');
    const badRole = buildStepPatch('birthdays', { birthdayChannelId: TEXT, birthdayAnnounceHour: '9', birthdayRoleId: '999' }, CTX);
    assert.equal(badRole.ok, false);
  });

  test('out-of-range ints and bad select values are errors', () => {
    assert.equal(buildStepPatch('birthdays', { birthdayAnnounceHour: '24' }, CTX).ok, false);
    assert.equal(buildStepPatch('automod', { spamAction: 'ban', spamMaxMessages: '5', spamWindowSeconds: '5' }, CTX).ok, false);
    assert.equal(buildStepPatch('starboard', { starboardThreshold: '0', starboardEmoji: '⭐' }, CTX).ok, false);
  });

  test('reaction roles: blank is a valid no-op form, partial is an error, @everyone refused', () => {
    const blank = buildStepPatch('reactionroles', {}, CTX);
    assert.equal(blank.ok, true);
    assert.deepEqual(blank.patches, {});
    const partial = buildStepPatch('reactionroles', { channelId: TEXT, roleId: ROLE }, CTX);
    assert.equal(partial.ok, false);
    const everyone = buildStepPatch('reactionroles', {
      channelId: TEXT, messageId: '123456789012345678', emojiUnicode: '🎮', roleId: CTX.guildId,
    }, CTX);
    assert.equal(everyone.ok, false);
    assert.match(everyone.errors.join(' '), /@everyone/);
    const good = buildStepPatch('reactionroles', {
      channelId: TEXT, messageId: '123456789012345678', emojiUnicode: '🎮', roleId: ROLE,
    }, CTX);
    assert.equal(good.ok, true, good.errors.join(' '));
    assert.equal(good.special.roleId, ROLE);
  });

  test('tempvc: blank category is a valid no-op form, category must be a category', () => {
    assert.equal(buildStepPatch('tempvc', { name: '➕ Join to Create' }, CTX).ok, true);
    assert.equal(buildStepPatch('tempvc', { categoryId: TEXT, name: 'x' }, CTX).ok, false);
    const good = buildStepPatch('tempvc', { categoryId: CATEGORY, name: '➕ Join to Create' }, CTX);
    assert.equal(good.ok, true);
    assert.equal(good.special.categoryId, CATEGORY);
  });
});

describe('feature toggles step', () => {
  test('states from rows: global off wins and is flagged', () => {
    const states = featureStatesFromRows([
      { feature: 'music', guild_id: '', enabled: 0 },
      { feature: 'tickets', guild_id: '111', enabled: 0 },
      { feature: 'tickets', guild_id: '', enabled: 1 },
      { feature: 'nope', guild_id: '', enabled: 0 },
    ]);
    assert.deepEqual(states.music, { enabled: false, globalOff: true });
    assert.deepEqual(states.tickets, { enabled: false, globalOff: false });
    assert.deepEqual(states.leveling, { enabled: true, globalOff: false });
    assert.equal(Object.keys(states).length, FEATURES.length);
  });

  test('only changes are written; untouched form writes nothing', () => {
    const current = featureStatesFromRows([{ feature: 'music', guild_id: '', enabled: 0 }]);
    const body = {};
    for (const f of FEATURES) if (current[f].enabled) body[`feature_${f}`] = 'true';
    assert.deepEqual(buildFeatureChanges(body, current), []);
    body.feature_tickets = undefined;
    delete body.feature_tickets;
    assert.deepEqual(buildFeatureChanges(body, current), [{ feature: 'tickets', enabled: false }]);
  });

  test('a globally-off feature is never written, even if checked', () => {
    const current = featureStatesFromRows([{ feature: 'music', guild_id: '', enabled: 0 }]);
    const changes = buildFeatureChanges({ feature_music: 'true' }, current);
    assert.ok(!changes.some((c) => c.feature === 'music'));
  });
});

describe('skip leaves settings untouched (route wiring)', () => {
  // The pure core has no settings to touch; this pins the dashboard
  // route contract: skip/back return before any save path runs, and
  // the save paths are the existing ones.
  const dashboard = fs.readFileSync(path.join(__dirname, '..', 'src', 'dashboard.js'), 'utf8');
  const wizardRoutes = dashboard.slice(
    dashboard.indexOf("app.get('/guilds/:id/setup-wizard'"),
    dashboard.indexOf('// --- Per-server settings pages'),
  );

  test('wizard routes exist and are guild-admin gated', () => {
    assert.ok(wizardRoutes.includes("app.get('/guilds/:id/setup-wizard', requireAuth, requireGuildAccess"));
    assert.ok(wizardRoutes.includes("app.post('/guilds/:id/setup-wizard/:step', requireAuth, requireGuildAccess"));
  });

  test('skip/back branch applies no settings patch', () => {
    const skipBranch = wizardRoutes.slice(
      wizardRoutes.indexOf("if (action === 'skip' || action === 'back')"),
      wizardRoutes.indexOf("if (action !== 'save')"),
    );
    assert.ok(skipBranch.length > 0);
    for (const savePath of ['setGuildSettings', 'setPremiumSettings', 'setSettings', 'setLogChannels', 'setToggle', 'addMapping', 'registerHub']) {
      assert.ok(!skipBranch.includes(savePath), `skip/back must not call ${savePath}`);
    }
  });

  test('save branch writes through the existing save paths only', () => {
    for (const savePath of [
      'setGuildSettings(id, built.patches.guild)',
      "require('./utils/premiumSettings').setPremiumSettings(id, built.patches.premium)",
      "require('./utils/automod').setSettings(id, built.patches.automod)",
      'setLogChannels(id, { master:',
      "setToggle('feature_toggles', change.feature, id,",
      'addMapping(',
      'registerHub(id, channelId, categoryId, 1)',
    ]) {
      assert.ok(wizardRoutes.includes(savePath), savePath);
    }
  });

  test('completion is audited', () => {
    assert.ok(wizardRoutes.includes("'setup-wizard.complete'"));
  });

  test('wizardUrl builds the dashboard link for /utility setup', () => {
    assert.equal(wizardUrl('https://dash.example.com/', '123'), 'https://dash.example.com/guilds/123/setup-wizard');
    assert.equal(wizardUrl('', '123'), '/guilds/123/setup-wizard');
  });
});
