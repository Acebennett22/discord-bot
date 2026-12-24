require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  SUGGESTION_CATEGORIES,
  SUGGESTION_STATUSES,
  STATUS_LABEL,
  STATUS_COLOR,
  VOTABLE_STATUSES,
  TITLE_MIN,
  TITLE_MAX,
  DESCRIPTION_MIN,
  DESCRIPTION_MAX,
  validateSuggestion,
  categoryLabel,
  featureEmbed,
  featureComponents,
  nextVote,
  castFeatureVote,
} = require('../src/utils/featureSuggestions');

const valid = { title: 'Add a thing', description: 'A longer description of the thing.', category: 'command' };

describe('validateSuggestion', () => {
  test('accepts and trims a valid submission', () => {
    const result = validateSuggestion({
      title: '  Add a thing  ',
      description: `  ${valid.description}  `,
      category: 'COMMAND',
    });
    assert.deepEqual(result, { ok: true, value: valid });
  });

  test('category defaults to other and must be a known category', () => {
    assert.equal(validateSuggestion({ title: valid.title, description: valid.description }).value.category, 'other');
    const bad = validateSuggestion({ ...valid, category: 'nonsense' });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /category/);
    for (const [value] of SUGGESTION_CATEGORIES) {
      assert.equal(validateSuggestion({ ...valid, category: value }).ok, true, value);
    }
  });

  test('title length bounds are inclusive', () => {
    const at = (n) => validateSuggestion({ ...valid, title: 'x'.repeat(n) }).ok;
    assert.equal(at(TITLE_MIN - 1), false);
    assert.equal(at(TITLE_MIN), true);
    assert.equal(at(TITLE_MAX), true);
    assert.equal(at(TITLE_MAX + 1), false);
  });

  test('description length bounds are inclusive', () => {
    const at = (n) => validateSuggestion({ ...valid, description: 'x'.repeat(n) }).ok;
    assert.equal(at(DESCRIPTION_MIN - 1), false);
    assert.equal(at(DESCRIPTION_MIN), true);
    assert.equal(at(DESCRIPTION_MAX), true);
    assert.equal(at(DESCRIPTION_MAX + 1), false);
  });

  test('empty / missing input is rejected, not truncated into validity', () => {
    assert.equal(validateSuggestion().ok, false);
    assert.equal(validateSuggestion({}).ok, false);
    assert.equal(validateSuggestion({ title: '   ', description: '   ' }).ok, false);
  });
});

describe('categories and statuses stay consistent', () => {
  test('every status has a label and color; final statuses are not votable', () => {
    for (const status of SUGGESTION_STATUSES) {
      assert.ok(STATUS_LABEL[status], `${status} label`);
      assert.equal(typeof STATUS_COLOR[status], 'number', `${status} color`);
    }
    for (const status of VOTABLE_STATUSES) assert.ok(SUGGESTION_STATUSES.includes(status));
    assert.ok(!VOTABLE_STATUSES.has('added'));
    assert.ok(!VOTABLE_STATUSES.has('declined'));
  });

  test('categoryLabel falls back to Other', () => {
    assert.equal(categoryLabel('music'), 'Music');
    assert.equal(categoryLabel('no-such-category'), 'Other');
  });
});

describe('vote logic', () => {
  test('nextVote: first vote sets, same vote toggles off, other vote switches', () => {
    assert.equal(nextVote(null, 'up'), 'up');
    assert.equal(nextVote(null, 'down'), 'down');
    assert.equal(nextVote('up', 'up'), null);
    assert.equal(nextVote('down', 'down'), null);
    assert.equal(nextVote('up', 'down'), 'down');
    assert.equal(nextVote('down', 'up'), 'up');
  });

  test('castFeatureVote rejects unknown votes before touching the DB', async () => {
    assert.deepEqual(await castFeatureVote(1, '123', 'sideways'), { ok: false, error: 'Unknown vote.' });
  });

  test('castFeatureVote without a database reports the suggestion missing', async () => {
    // Tests never call initDatabase(), so the DB layer is disabled and
    // getFeatureSuggestion returns null — no prod DB needed.
    const result = await castFeatureVote(999, '123', 'up');
    assert.equal(result.ok, false);
    assert.match(result.error, /no longer exists/);
  });

  test('vote buttons only while the idea is live', () => {
    const base = {
      id: 7,
      title: 'T',
      description: 'D'.repeat(20),
      category: 'other',
      submitter_id: '123',
      votes_up: 2,
      votes_down: 1,
    };
    for (const status of SUGGESTION_STATUSES) {
      const components = featureComponents({ ...base, status });
      if (VOTABLE_STATUSES.has(status)) {
        assert.equal(components.length, 1, status);
        const ids = components[0].components.map((b) => b.data.custom_id);
        assert.deepEqual(ids, ['feature_up:7', 'feature_down:7']);
      } else {
        assert.deepEqual(components, [], status);
      }
    }
  });

  test('featureEmbed shows submitter, category, status, and counts', () => {
    const embed = featureEmbed({
      id: 7,
      title: 'Add a thing',
      description: valid.description,
      category: 'command',
      status: 'planned',
      submitter_id: '123456',
      submitter_name: 'Ace',
      votes_up: 3,
      votes_down: 1,
    });
    const fields = Object.fromEntries(embed.data.fields.map((f) => [f.name, f.value]));
    assert.equal(fields['Suggested by'], '<@123456>');
    assert.equal(fields.Category, 'Slash command');
    assert.equal(fields.Status, STATUS_LABEL.planned);
    assert.match(fields.Votes, /3/);
    assert.match(fields.Votes, /1/);

    const local = featureEmbed({
      id: 8,
      title: 'Local idea',
      description: valid.description,
      category: 'other',
      status: 'new',
      submitter_id: 'local:5',
      submitter_name: 'LocalUser',
      votes_up: 0,
      votes_down: 0,
    });
    const localFields = Object.fromEntries(local.data.fields.map((f) => [f.name, f.value]));
    assert.equal(localFields['Suggested by'], 'LocalUser');
  });
});

describe('fan-out to every configured server (3.1.0)', () => {
  const {
    fanOutFeatureSuggestion,
    syncFeatureSuggestionPosts,
    syncFeatureSuggestionEverywhere,
  } = require('../src/utils/featureSuggestions');

  const suggestion = {
    id: 42, title: 'Fan out', description: 'Post everywhere please.',
    category: 'other', status: 'new', submitter_id: '123', votes_up: 0, votes_down: 0,
  };
  const targets = [
    { guildId: 'g1', channelId: 'c1' },
    { guildId: 'g2', channelId: 'c2' },
    { guildId: 'g3', channelId: 'c3' },
  ];

  test('posts to all targets, records each, one failure does not stop the rest', async () => {
    const recorded = [];
    const send = async (target) => {
      if (target.guildId === 'g2') throw new Error('Missing Permissions');
      return `msg-${target.guildId}`;
    };
    const result = await fanOutFeatureSuggestion(suggestion, {
      targets,
      existingPosts: [],
      send,
      recordPost: async (...args) => recorded.push(args),
    });
    assert.deepEqual(result.posted.map((p) => p.guildId), ['g1', 'g3']);
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].guildId, 'g2');
    assert.match(result.failed[0].error, /Missing Permissions/);
    assert.deepEqual(recorded, [
      [42, 'g1', 'c1', 'msg-g1'],
      [42, 'g3', 'c3', 'msg-g3'],
    ]);
  });

  test('servers that already have a copy are skipped (no double-post)', async () => {
    const sentTo = [];
    const result = await fanOutFeatureSuggestion(suggestion, {
      targets,
      existingPosts: [{ guildId: 'g1', channelId: 'c1', messageId: 'msg-g1' }],
      send: async (target) => { sentTo.push(target.guildId); return `msg-${target.guildId}`; },
    });
    assert.deepEqual(sentTo, ['g2', 'g3']);
    assert.equal(result.posted.length, 2);
  });

  test('sync edits every copy; deleted message is flagged unknownMessage', async () => {
    const posts = [
      { guildId: 'g1', channelId: 'c1', messageId: 'm1' },
      { guildId: 'g2', channelId: 'c2', messageId: 'm2' },
      { guildId: 'g3', channelId: 'c3', messageId: 'm3' },
    ];
    const edited = [];
    const result = await syncFeatureSuggestionPosts(
      { ...suggestion, status: 'added', votes_up: 5 },
      {
        posts,
        edit: async (post, s) => {
          if (post.guildId === 'g2') {
            const err = new Error('Unknown Message');
            err.code = 10008;
            throw err;
          }
          edited.push([post.guildId, s.status, s.votes_up]);
        },
      },
    );
    assert.deepEqual(edited, [['g1', 'added', 5], ['g3', 'added', 5]]);
    assert.equal(result.synced.length, 2);
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].unknownMessage, true);
  });

  test('everywhere: votable backfills missing servers then syncs all copies', async () => {
    const sentTo = [];
    const edited = [];
    const result = await syncFeatureSuggestionEverywhere(suggestion, {
      targets,
      posts: [{ suggestionId: 42, guildId: 'g1', channelId: 'c1', messageId: 'm1' }],
      send: async (target) => { sentTo.push(target.guildId); return `msg-${target.guildId}`; },
      edit: async (post) => { edited.push(post.guildId); },
    });
    assert.deepEqual(sentTo, ['g2', 'g3']);
    assert.deepEqual(edited.sort(), ['g1', 'g2', 'g3']);
    assert.equal(result.posted.length, 2);
    assert.equal(result.synced.length, 3);
  });

  test('everywhere: added/declined never newly posts, only syncs (buttons off)', async () => {
    for (const status of ['added', 'declined']) {
      const sentTo = [];
      const edited = [];
      const result = await syncFeatureSuggestionEverywhere(
        { ...suggestion, status },
        {
          targets,
          posts: [{ suggestionId: 42, guildId: 'g1', channelId: 'c1', messageId: 'm1' }],
          send: async (target) => { sentTo.push(target.guildId); return 'x'; },
          edit: async (post, s) => {
            edited.push(post.guildId);
            // The edit payload for a final status carries no buttons.
            assert.deepEqual(featureComponents(s), []);
          },
        },
      );
      assert.deepEqual(sentTo, [], status);
      assert.deepEqual(edited, ['g1'], status);
      assert.equal(result.posted.length, 0, status);
    }
  });

  test('everywhere: a failing server never throws out of the sync', async () => {
    const result = await syncFeatureSuggestionEverywhere(suggestion, {
      targets,
      posts: [],
      send: async () => { throw new Error('Missing Access'); },
      edit: async () => { throw new Error('Missing Access'); },
    });
    assert.equal(result.posted.length, 0);
    assert.equal(result.postFailed.length, 3);
  });
});
