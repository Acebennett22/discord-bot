// Health / uptime alerts (3.1.0): DM the bot owner (config.ownerId)
// when something is actually wrong — a shard disconnect that does not
// heal itself, a shard process death that does not respawn, or an
// error-rate spike — and one recovery DM when it clears.
//
// Why the grace windows: gateway disconnects and deploy restarts are
// normal and usually heal in seconds. An incident only alerts if it is
// still open after its grace window (config.health.alerts.*GraceSeconds),
// so a normal restart never DMs anyone. One alert per incident and one
// recovery per alerted incident — repeated disconnect/error events while
// an incident is open are deduped by the tracker below, never re-DMed.
//
// Where it runs:
//   - Each shard worker (index.js) watches its own gateway disconnects
//     and its own error rate (via errorLogger's listener hook). The
//     incident key carries the shard id, so two shards spiking at once
//     are two incidents, and no shard can double-report another's.
//   - The shard manager (src/shardManager.js) watches shard *process*
//     death — a dead worker cannot DM anyone — and DMs over REST. A
//     respawn that reaches ready inside the grace window stays silent.
//   - Unsharded runs get the worker behaviour for shard 0.
//
// DM failures are logged (warn level, so they cannot feed the error-rate
// counter) and the alert is retried from an outbox until it lands or is
// an hour old — a disconnect caused by a network outage must not eat
// the very alert that explains it. Alert-then-recovery order is kept.
const { EmbedBuilder, Events } = require('discord.js');
const config = require('./config');
const errorLogger = require('./errorLogger');

const DEFAULTS = {
  enabled: true,
  // A gateway disconnect still open after this long is an incident.
  disconnectGraceSeconds: 120,
  // A dead shard process not ready again after this long is an incident.
  // Sized for a deploy restart (pull + npm ci + respawn) staying silent.
  shardDeathGraceSeconds: 180,
  // Incidents that start inside this window after process start are held
  // until it ends (and dropped if they clear first) — startup noise and
  // the reconnect churn of a fresh deploy do not alert.
  startupGraceSeconds: 180,
  // Error-rate spike: this many error-level log entries inside the
  // window opens an incident; it recovers when the window drains below
  // the threshold.
  errorThreshold: 10,
  errorWindowSeconds: 300,
  // How often open incidents / the error window / the DM outbox are
  // re-checked. Also the worst-case alert latency past a grace window.
  checkIntervalSeconds: 15,
};

// Resolve config.health.alerts over the defaults. Garbage values fall
// back per-key; `enabled: false` is the only off switch. Pure, so the
// config surface is unit-testable without a config.json.
function resolveAlertConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULTS };
  if (src.enabled === false) out.enabled = false;
  for (const key of Object.keys(DEFAULTS)) {
    if (key === 'enabled') continue;
    const n = Number(src[key]);
    if (Number.isFinite(n) && n > 0) out[key] = n;
  }
  out.errorThreshold = Math.max(1, Math.floor(out.errorThreshold));
  return out;
}

// ---------------------------------------------------------------------------
// Incident state machine (pure — inject `at` timestamps, get actions out).
//
//   report(key, detail, at, graceMs)  open (or refresh) an incident
//   recover(key, at)                  close it
//   tick(at)                          -> [{ type: 'alert'|'recovery', ... }]
//
// An incident alerts at most once: when a tick finds it still open past
// startedAt + graceMs (and past the startup hold, if any). Recovering
// before the alert fires cancels the incident silently — no alert, no
// recovery. Recovering after it fires queues exactly one recovery.
// Re-reporting an open incident updates its detail but never re-alerts
// and never resets the grace clock.
function createIncidentTracker({ startupHoldUntil = 0 } = {}) {
  const incidents = new Map(); // key -> { detail, startedAt, graceMs, alerted }
  const pendingRecoveries = []; // actions queued by recover(), drained by tick()

  function report(key, detail, at, graceMs) {
    const existing = incidents.get(key);
    if (existing) {
      existing.detail = detail;
      return existing;
    }
    const incident = { key, detail, startedAt: at, graceMs: Math.max(0, graceMs || 0), alerted: false };
    incidents.set(key, incident);
    return incident;
  }

  function recover(key, at) {
    const incident = incidents.get(key);
    if (!incident) return false;
    incidents.delete(key);
    if (incident.alerted) {
      pendingRecoveries.push({
        type: 'recovery',
        key,
        detail: incident.detail,
        startedAt: incident.startedAt,
        at,
        durationMs: Math.max(0, at - incident.startedAt),
      });
    }
    return true;
  }

  function tick(at) {
    const actions = pendingRecoveries.splice(0, pendingRecoveries.length);
    for (const incident of incidents.values()) {
      if (incident.alerted) continue;
      const alertAt = Math.max(incident.startedAt + incident.graceMs, startupHoldUntil);
      if (at >= alertAt) {
        incident.alerted = true;
        actions.push({
          type: 'alert',
          key: incident.key,
          detail: incident.detail,
          startedAt: incident.startedAt,
          at,
          durationMs: Math.max(0, at - incident.startedAt),
        });
      }
    }
    return actions;
  }

  return {
    report,
    recover,
    tick,
    isOpen: (key) => incidents.has(key),
    openCount: () => incidents.size,
  };
}

// Sliding-window error counter: record(at) returns the count inside the
// window ending at `at`; count(at) prunes and reads without recording.
function createErrorWindow(windowMs) {
  const stamps = [];
  function prune(at) {
    const cutoff = at - windowMs;
    let i = 0;
    while (i < stamps.length && stamps[i] <= cutoff) i++;
    if (i) stamps.splice(0, i);
  }
  return {
    record(at) { stamps.push(at); prune(at); return stamps.length; },
    count(at) { prune(at); return stamps.length; },
  };
}

// Human duration for alert text: "45s", "3m 20s", "1h 5m".
function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

// One alert/recovery action -> embed fields. Shared by the worker (DM
// via discord.js) and the manager (DM via REST) so both read the same.
function formatAlert(action) {
  const { kind, shardId, summary } = action.detail || {};
  const label = kind === 'disconnect'
    ? `Shard ${shardId} disconnected`
    : kind === 'shard-death'
      ? `Shard ${shardId} process died`
      : kind === 'error-rate'
        ? `Error-rate spike${shardId != null ? ` on shard ${shardId}` : ''}`
        : 'Bot health incident';
  if (action.type === 'recovery') {
    return {
      title: `✅ Recovered: ${label}`,
      description: `${summary || 'The incident has cleared.'}\nOpen for ${formatDuration(action.durationMs)} (since <t:${Math.floor(action.startedAt / 1000)}:T>).`,
      color: 0x57f287,
    };
  }
  return {
    title: `🚨 Health alert: ${label}`,
    description: `${summary || 'Something is wrong with the bot.'}\nStill open after ${formatDuration(action.durationMs)} (since <t:${Math.floor(action.startedAt / 1000)}:T>). One alert per incident — you will get one more DM when it recovers.`,
    color: 0xed4245,
  };
}

// ---------------------------------------------------------------------------
// Alert delivery: an outbox so a failed DM is retried (in order) instead
// of dropped. `send(action)` must throw/reject on failure. Entries older
// than maxAgeMs are dropped with a log line — a day-old "shard down" DM
// landing after everything recovered is noise, not signal.
const OUTBOX_MAX_AGE_MS = 60 * 60_000;

function createAlertOutbox({ send, log = () => {}, maxAgeMs = OUTBOX_MAX_AGE_MS }) {
  const queue = []; // { action, queuedAt }
  let flushing = false;

  async function flush(at) {
    if (flushing) return;
    flushing = true;
    try {
      while (queue.length) {
        const head = queue[0];
        if (at - head.queuedAt > maxAgeMs) {
          queue.shift();
          log(`Dropping stale health ${head.action.type} for ${head.action.key} (undeliverable for over ${formatDuration(maxAgeMs)}).`);
          continue;
        }
        try {
          await send(head.action);
          queue.shift();
        } catch (err) {
          log(`Health ${head.action.type} DM for ${head.action.key} failed (will retry): ${err?.message || err}`);
          break; // keep order: recovery never overtakes its alert
        }
      }
    } finally {
      flushing = false;
    }
  }

  return {
    push(action, at) { queue.push({ action, queuedAt: at }); return flush(at); },
    flush,
    size: () => queue.length,
  };
}

function logAlertProblem(message) {
  console.warn(`[health-alerts] ${message}`);
  // Warn level on purpose: errorLogger's listener only fires for
  // error-level entries, so a failing alert DM can never feed the
  // error-rate incident it is trying to report.
  errorLogger.log({ level: 'warn', message: `Health alerts: ${message}`, context: { type: 'health-alerts' } }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Worker side: gateway disconnects + error rate for this process's shard.
let workerStarted = false;

function startHealthAlerts(client, options = {}) {
  if (workerStarted) return null;
  const cfg = resolveAlertConfig(options.config ?? config.health?.alerts);
  const ownerId = options.ownerId ?? config.ownerId;
  if (!cfg.enabled) return null;
  if (!ownerId) {
    console.warn('[health-alerts] config.ownerId is not set — health alert DMs are disabled.');
    return null;
  }
  workerStarted = true;

  const startedAt = Date.now();
  const tracker = createIncidentTracker({ startupHoldUntil: startedAt + cfg.startupGraceSeconds * 1000 });
  const errorWindow = createErrorWindow(cfg.errorWindowSeconds * 1000);
  const shardId = client.shard?.ids?.[0] ?? 0;
  const disconnectKey = `shard:${shardId}:disconnect`;
  const errorKey = `shard:${shardId}:error-rate`;

  const sendDm = options.sendDm || (async (action) => {
    const user = await client.users.fetch(ownerId);
    const { title, description, color } = formatAlert(action);
    await user.send({ embeds: [new EmbedBuilder().setTitle(title).setDescription(description).setColor(color).setTimestamp(new Date(action.at))] });
  });
  const outbox = createAlertOutbox({ send: sendDm, log: logAlertProblem });

  const drain = () => {
    const now = Date.now();
    // Error-rate recovery is time-based, not event-based: the incident
    // clears when the sliding window drains below the threshold.
    if (tracker.isOpen(errorKey) && errorWindow.count(now) < cfg.errorThreshold) {
      tracker.recover(errorKey, now);
    }
    for (const action of tracker.tick(now)) outbox.push(action, now);
    outbox.flush(now);
  };

  client.on(Events.ShardDisconnect, (closeEvent, id) => {
    tracker.report(disconnectKey, {
      kind: 'disconnect',
      shardId: id ?? shardId,
      summary: `The gateway connection closed${closeEvent?.code ? ` (code ${closeEvent.code})` : ''} and has not reconnected. Commands in this shard's servers will not respond until it does.`,
    }, Date.now(), cfg.disconnectGraceSeconds * 1000);
    drain();
  });
  const onBack = () => { tracker.recover(disconnectKey, Date.now()); drain(); };
  client.on(Events.ShardResume, onBack);
  client.on(Events.ShardReady, onBack);

  // Error-rate spike: count this process's error-level log entries.
  // addErrorListener coexists with botLogs.notifyError (the per-error
  // bot-log channel ping) instead of replacing it.
  errorLogger.addErrorListener((entry) => {
    const now = Date.now();
    const count = errorWindow.record(now);
    if (count >= cfg.errorThreshold) {
      tracker.report(errorKey, {
        kind: 'error-rate',
        shardId,
        summary: `${count} errors logged in the last ${formatDuration(cfg.errorWindowSeconds * 1000)} (threshold ${cfg.errorThreshold}). Latest: ${String(entry?.message || 'unknown').slice(0, 300)}`,
      }, now, 0);
    }
    drain();
  });

  const timer = setInterval(drain, cfg.checkIntervalSeconds * 1000);
  timer.unref?.();
  console.log(`[health-alerts] Owner DM alerts on (disconnect grace ${cfg.disconnectGraceSeconds}s, error spike ${cfg.errorThreshold}/${cfg.errorWindowSeconds}s, startup grace ${cfg.startupGraceSeconds}s).`);
  return { tracker, outbox, drain, stop: () => clearInterval(timer) };
}

// ---------------------------------------------------------------------------
// Manager side: shard process death. The manager has no gateway client,
// so the DM goes over REST with the bot token (never logged). A respawn
// reaching ready inside the grace window cancels the incident silently,
// which is what keeps deploy restarts from DMing the owner.
function startShardDeathAlerts(manager, options = {}) {
  const cfg = resolveAlertConfig(options.config ?? config.health?.alerts);
  const ownerId = options.ownerId ?? config.ownerId;
  if (!cfg.enabled) return null;
  if (!ownerId) {
    console.warn('[health-alerts] config.ownerId is not set — shard-death DM alerts are disabled.');
    return null;
  }
  const startedAt = Date.now();
  const tracker = createIncidentTracker({ startupHoldUntil: startedAt + cfg.startupGraceSeconds * 1000 });

  let dmChannelId = null;
  const sendDm = options.sendDm || (async (action) => {
    const headers = { Authorization: `Bot ${config.token}`, 'Content-Type': 'application/json' };
    if (!dmChannelId) {
      const res = await fetch('https://discord.com/api/v10/users/@me/channels', {
        method: 'POST', headers, body: JSON.stringify({ recipient_id: ownerId }),
      });
      if (!res.ok) throw new Error(`Discord DM channel open failed (HTTP ${res.status})`);
      dmChannelId = (await res.json()).id;
    }
    const { title, description, color } = formatAlert(action);
    const res = await fetch(`https://discord.com/api/v10/channels/${dmChannelId}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ embeds: [{ title, description, color, timestamp: new Date(action.at).toISOString() }] }),
    });
    if (!res.ok) {
      dmChannelId = null; // re-open next attempt; the channel may be gone
      throw new Error(`Discord DM send failed (HTTP ${res.status})`);
    }
  });
  const outbox = createAlertOutbox({ send: sendDm, log: logAlertProblem });
  const drain = () => {
    const now = Date.now();
    for (const action of tracker.tick(now)) outbox.push(action, now);
    outbox.flush(now);
  };

  // shardCreate fires for the first launch AND every respawn, so the
  // death/ready listeners are attached per shard object here.
  manager.on('shardCreate', (shard) => {
    shard.on('death', () => {
      tracker.report(`shard:${shard.id}:death`, {
        kind: 'shard-death',
        shardId: shard.id,
        summary: 'The shard process exited and the replacement has not become ready. The shard manager respawns it automatically — if this alert fired, the respawn is stuck or crash-looping.',
      }, Date.now(), cfg.shardDeathGraceSeconds * 1000);
      drain();
    });
    shard.on('ready', () => {
      tracker.recover(`shard:${shard.id}:death`, Date.now());
      drain();
    });
  });

  const timer = setInterval(drain, cfg.checkIntervalSeconds * 1000);
  timer.unref?.();
  console.log(`[health-alerts] Shard-death DM alerts on (grace ${cfg.shardDeathGraceSeconds}s).`);
  return { tracker, outbox, drain, stop: () => clearInterval(timer) };
}

module.exports = {
  DEFAULTS,
  resolveAlertConfig,
  createIncidentTracker,
  createErrorWindow,
  createAlertOutbox,
  formatDuration,
  formatAlert,
  startHealthAlerts,
  startShardDeathAlerts,
};
