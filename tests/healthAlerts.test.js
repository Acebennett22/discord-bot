require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULTS,
  resolveAlertConfig,
  createIncidentTracker,
  createErrorWindow,
  createAlertOutbox,
  formatDuration,
  formatAlert,
} = require('../src/utils/healthAlerts');

const S = 1000;

describe('resolveAlertConfig', () => {
  test('defaults when unset or garbage', () => {
    assert.deepEqual(resolveAlertConfig(undefined), DEFAULTS);
    assert.deepEqual(resolveAlertConfig('nope'), DEFAULTS);
    assert.deepEqual(resolveAlertConfig({ disconnectGraceSeconds: 'abc', errorThreshold: -3 }), DEFAULTS);
  });

  test('overrides apply per key; enabled:false is the off switch', () => {
    const cfg = resolveAlertConfig({ enabled: false, disconnectGraceSeconds: 30, errorThreshold: 3.9 });
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.disconnectGraceSeconds, 30);
    assert.equal(cfg.errorThreshold, 3);
    assert.equal(cfg.errorWindowSeconds, DEFAULTS.errorWindowSeconds);
    // Only an explicit false disables — a missing/garbage value stays on.
    assert.equal(resolveAlertConfig({ enabled: 'false' }).enabled, true);
  });
});

describe('incident tracker: alert -> dedupe -> recovery', () => {
  test('no alert inside the grace window; exactly one after it', () => {
    const tracker = createIncidentTracker();
    tracker.report('shard:0:disconnect', { kind: 'disconnect', shardId: 0 }, 0, 120 * S);
    assert.deepEqual(tracker.tick(60 * S), []);
    assert.deepEqual(tracker.tick(119 * S), []);
    const actions = tracker.tick(120 * S);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].type, 'alert');
    assert.equal(actions[0].key, 'shard:0:disconnect');
    // Dedupe: further ticks and re-reports never re-alert.
    tracker.report('shard:0:disconnect', { kind: 'disconnect', shardId: 0 }, 200 * S, 120 * S);
    assert.deepEqual(tracker.tick(300 * S), []);
    assert.deepEqual(tracker.tick(10_000 * S), []);
  });

  test('recovery after an alert fires exactly once, with duration', () => {
    const tracker = createIncidentTracker();
    tracker.report('k', { kind: 'disconnect', shardId: 1 }, 0, 60 * S);
    tracker.tick(60 * S); // alert
    assert.equal(tracker.recover('k', 180 * S), true);
    const actions = tracker.tick(180 * S);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].type, 'recovery');
    assert.equal(actions[0].durationMs, 180 * S);
    // Second recover is a no-op; no duplicate recovery DM.
    assert.equal(tracker.recover('k', 200 * S), false);
    assert.deepEqual(tracker.tick(200 * S), []);
  });

  test('recovering inside the grace window is silent (normal restart)', () => {
    const tracker = createIncidentTracker();
    tracker.report('shard:0:death', { kind: 'shard-death', shardId: 0 }, 0, 180 * S);
    tracker.recover('shard:0:death', 45 * S); // respawned and ready
    assert.deepEqual(tracker.tick(600 * S), []);
    assert.equal(tracker.openCount(), 0);
  });

  test('a recovered incident can alert again as a new incident', () => {
    const tracker = createIncidentTracker();
    tracker.report('k', { kind: 'disconnect', shardId: 0 }, 0, 60 * S);
    tracker.tick(60 * S);
    tracker.recover('k', 70 * S);
    tracker.tick(70 * S);
    tracker.report('k', { kind: 'disconnect', shardId: 0 }, 1000 * S, 60 * S);
    assert.deepEqual(tracker.tick(1059 * S), []);
    assert.equal(tracker.tick(1060 * S)[0].type, 'alert');
  });

  test('startup hold delays alerts and drops incidents that clear during it', () => {
    const tracker = createIncidentTracker({ startupHoldUntil: 180 * S });
    // Zero-grace incident (error spike) at t=10s: held until t=180s.
    tracker.report('errors', { kind: 'error-rate', shardId: 0 }, 10 * S, 0);
    assert.deepEqual(tracker.tick(179 * S), []);
    assert.equal(tracker.tick(180 * S)[0].type, 'alert');

    const tracker2 = createIncidentTracker({ startupHoldUntil: 180 * S });
    tracker2.report('errors', { kind: 'error-rate', shardId: 0 }, 10 * S, 0);
    tracker2.recover('errors', 60 * S); // cleared during startup grace
    assert.deepEqual(tracker2.tick(600 * S), []);
  });

  test('independent keys do not dedupe each other', () => {
    const tracker = createIncidentTracker();
    tracker.report('shard:0:disconnect', { kind: 'disconnect', shardId: 0 }, 0, 60 * S);
    tracker.report('shard:1:disconnect', { kind: 'disconnect', shardId: 1 }, 0, 60 * S);
    assert.equal(tracker.tick(60 * S).length, 2);
    tracker.recover('shard:0:disconnect', 90 * S);
    const actions = tracker.tick(90 * S);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].key, 'shard:0:disconnect');
    assert.equal(tracker.isOpen('shard:1:disconnect'), true);
  });
});

describe('error window', () => {
  test('counts inside the window and drains as time passes', () => {
    const win = createErrorWindow(300 * S);
    for (let i = 0; i < 9; i++) win.record(i * S);
    assert.equal(win.record(9 * S), 10); // threshold crossing
    assert.equal(win.count(299 * S), 10);
    // At t=301s the t=0 and t=1s entries have aged out of a 300s window.
    assert.equal(win.count(301 * S), 8);
    assert.equal(win.count(10_000 * S), 0);
  });
});

describe('alert outbox', () => {
  test('failed DMs retry in order; recovery never overtakes its alert', async () => {
    const sent = [];
    let failuresLeft = 2;
    const outbox = createAlertOutbox({
      send: async (action) => {
        if (failuresLeft > 0) { failuresLeft--; throw new Error('DMs closed'); }
        sent.push(action.type);
      },
      log: () => {},
    });
    await outbox.push({ type: 'alert', key: 'k' }, 0);
    await outbox.push({ type: 'recovery', key: 'k' }, S);
    assert.deepEqual(sent, []);
    assert.equal(outbox.size(), 2);
    await outbox.flush(2 * S);
    assert.deepEqual(sent, ['alert', 'recovery']);
    assert.equal(outbox.size(), 0);
  });

  test('stale undeliverable alerts are dropped, not delivered late', async () => {
    const sent = [];
    const logs = [];
    const outbox = createAlertOutbox({
      send: async (action) => { sent.push(action.type); },
      log: (m) => logs.push(m),
      maxAgeMs: 60 * S,
    });
    // Queue without flushing past the age limit by failing the first send.
    let fail = true;
    const outbox2 = createAlertOutbox({
      send: async (action) => { if (fail) throw new Error('down'); sent.push(action.type); },
      log: (m) => logs.push(m),
      maxAgeMs: 60 * S,
    });
    await outbox2.push({ type: 'alert', key: 'k' }, 0);
    fail = false;
    await outbox2.flush(61 * S);
    assert.deepEqual(sent, []);
    assert.equal(outbox2.size(), 0);
    assert.match(logs.join('\n'), /Dropping stale/);
    assert.equal(outbox.size(), 0);
  });
});

describe('alert formatting', () => {
  test('formatDuration shapes', () => {
    assert.equal(formatDuration(45 * S), '45s');
    assert.equal(formatDuration(200 * S), '3m 20s');
    assert.equal(formatDuration(180 * S), '3m');
    assert.equal(formatDuration(3900 * S), '1h 5m');
  });

  test('alert and recovery text name the incident and duration', () => {
    const base = { key: 'k', detail: { kind: 'disconnect', shardId: 2, summary: 'Gateway closed.' }, startedAt: 0, at: 180 * S, durationMs: 180 * S };
    const alert = formatAlert({ ...base, type: 'alert' });
    assert.match(alert.title, /Shard 2 disconnected/);
    assert.match(alert.description, /Gateway closed/);
    assert.match(alert.description, /3m/);
    const recovery = formatAlert({ ...base, type: 'recovery' });
    assert.match(recovery.title, /Recovered: Shard 2 disconnected/);
    assert.match(recovery.description, /Open for 3m/);
  });
});
