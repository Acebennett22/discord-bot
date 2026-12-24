const { test } = require('node:test');
const assert = require('node:assert/strict');
const { describeError } = require('../src/utils/describeError');

test('bare "failed" message keeps name and code', () => {
  const err = new Error('failed');
  err.name = 'DiscordAPIError';
  err.code = 50035;
  assert.equal(describeError(err), 'DiscordAPIError [50035]: failed');
});

test('plain Error is just its message', () => {
  assert.equal(describeError(new Error('boom')), 'boom');
});

test('cause chain is included', () => {
  const err = new Error('join failed', { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });
  assert.equal(describeError(err), 'join failed (cause: [ECONNRESET]: socket hang up)');
});

test('non-Error thrown values', () => {
  assert.equal(describeError('nope'), 'nope');
  assert.equal(describeError(null), 'Unknown error');
  assert.equal(describeError({ code: 4017 }), '[4017]');
});
