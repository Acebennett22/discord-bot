// Detect whether a process manager will bring the bot back after an exit.
// Used by /restart and /shutdown (2.0.0, L-28): in unsharded mode there is
// no ShardingManager to respawn, so exiting without a manager is a
// self-inflicted outage until someone starts the bot again manually.
// Detection signals (best-effort — a manager launched without these
// markers is indistinguishable from a bare `node` run, and is treated as
// unmanaged):
//   - PM2: sets pm_id / PM2_HOME in the managed process env.
//   - systemd: sets INVOCATION_ID (and JOURNAL_STREAM) for services.
//   - Docker: /.dockerenv exists (restart policy brings it back).
const fs = require('fs');

function detectProcessManager() {
  if (process.env.pm_id !== undefined || process.env.PM2_HOME) return 'PM2';
  if (process.env.INVOCATION_ID || process.env.JOURNAL_STREAM) return 'systemd';
  try {
    if (fs.existsSync('/.dockerenv')) return 'Docker';
  } catch {}
  return null;
}

module.exports = { detectProcessManager };
