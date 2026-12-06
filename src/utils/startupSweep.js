// Startup sweep (2.0.0, L-06): poll auto-end, ticket deletion, and trade
// expiry used to be plain in-memory setTimeouts that died on restart —
// a timed poll never auto-ended, a closed ticket channel was never
// deleted, a trade stayed pending past its 60s. On startup, resolve any
// due work left over from before the restart:
//   polls  — ends_at passed and not ended -> endPoll (same as the timer)
//   tickets — closed more than 60s ago (the reopen grace period) whose
//             channel still exists -> delete the channel
//   trades — pending/accepted past expires_at -> mark expired in the DB
//             (the proposal message cannot be edited after a restart —
//             there is no interaction object any more — but the row no
//             longer blocks a new trade, and the button handler re-reads
//             status before acting)
// Heists are NOT swept here — another 2.0.0 worker owns the heist
// startup sweep (H-07). Runs once from premiumReady (ClientReady).
const db = require('./database');
const errorLogger = require('./errorLogger');

async function sweepDuePolls(client) {
  let ended = 0;
  const rows = await db.query(
    "SELECT id, message_id FROM polls WHERE ended = 0 AND ends_at IS NOT NULL AND ends_at <= NOW()",
  ) || [];
  const { getPollByMessage, endPoll } = require('./polls');
  for (const row of rows) {
    try {
      const poll = row.message_id ? await getPollByMessage(row.message_id) : null;
      if (poll && !poll.ended) await endPoll(client, poll);
      else await db.query('UPDATE polls SET ended = 1 WHERE id = ?', [row.id]);
      ended += 1;
    } catch (err) {
      await errorLogger.log({ level: 'warn', commandName: 'poll', message: `Startup sweep: could not end due poll #${row.id}: ${err?.message || err}` }).catch(() => {});
    }
  }
  return ended;
}

async function sweepClosedTickets(client) {
  let deleted = 0;
  const rows = await db.query(
    "SELECT id, channel_id FROM tickets WHERE status = 'closed' AND channel_id IS NOT NULL AND closed_at <= NOW() - INTERVAL 60 SECOND",
  ) || [];
  for (const row of rows) {
    try {
      const channel = await client.channels.fetch(row.channel_id).catch(() => null);
      if (channel) {
        await channel.delete('Ticket closed — cleanup after restart').catch(() => {});
        deleted += 1;
      }
    } catch (err) {
      await errorLogger.log({ level: 'warn', commandName: 'ticket-close', message: `Startup sweep: could not delete closed ticket channel ${row.channel_id}: ${err?.message || err}` }).catch(() => {});
    }
  }
  return deleted;
}

async function sweepExpiredTrades() {
  const res = await db.query(
    "UPDATE trades SET status = 'expired' WHERE status IN ('pending', 'accepted') AND expires_at <= NOW()",
  );
  return res?.affectedRows ?? 0;
}

async function runStartupSweep(client) {
  if (!db.isEnabled()) return { polls: 0, tickets: 0, trades: 0 };
  const result = { polls: 0, tickets: 0, trades: 0 };
  try { result.polls = await sweepDuePolls(client); } catch {}
  try { result.tickets = await sweepClosedTickets(client); } catch {}
  try { result.trades = await sweepExpiredTrades(); } catch {}
  if (result.polls || result.tickets || result.trades) {
    await errorLogger.log({
      level: 'info', commandName: 'startup',
      message: `Startup sweep: ended ${result.polls} due poll(s), deleted ${result.tickets} closed ticket channel(s), expired ${result.trades} trade(s) left over from before the restart.`,
    }).catch(() => {});
  }
  return result;
}

module.exports = { runStartupSweep, sweepDuePolls, sweepClosedTickets, sweepExpiredTrades };
