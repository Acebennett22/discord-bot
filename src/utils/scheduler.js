// Scheduled messages + reminders: a 1-minute loop that sends anything
// due and marks it sent. Everything lives in MySQL, so scheduled items
// survive restarts. Started once from the ClientReady event
// (src/events/premiumReady.js).
//
// 2.0.0 (H-02 / M-04): a row is marked sent ONLY when delivery actually
// succeeded. A failed send leaves sent = 0 with an attempts counter and
// last_error; after MAX_ATTEMPTS failures the row is dead-lettered
// (dead = 1) and never retried, and the failure is logged via errorLogger
// so it is visible instead of silently lost. Rows are also claimed
// atomically (UPDATE ... WHERE sent = 0 AND <claim free> + affectedRows
// check) so two shards can never both send the same row; a claim older
// than CLAIM_TTL_MS is treated as stale (crashed claimer) and re-claimed.
const { EmbedBuilder } = require('discord.js');
const db = require('./database');
const { infoEmbed } = require('./embeds');
const { parseJsonColumn } = require('./jsonColumns');
const errorLogger = require('./errorLogger');

let started = false;

const MAX_ATTEMPTS = 5;
const CLAIM_TTL_MS = 5 * 60_000;

// Claim one due row for this process: only the claimer whose UPDATE
// affected a row may send it. Returns true when this process won the claim.
async function claimRow(table, id) {
  const res = await db.query(
    `UPDATE ${table} SET claimed_at = NOW() WHERE id = ? AND sent = 0 AND dead = 0
       AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL 5 MINUTE)`,
    [id],
  );
  return (res?.affectedRows ?? 0) === 1;
}

async function markSent(table, id) {
  await db.query(`UPDATE ${table} SET sent = 1, claimed_at = NULL WHERE id = ?`, [id]);
}

async function markFailed(table, row, errorMessage) {
  const attempts = (row.attempts || 0) + 1;
  const dead = attempts >= MAX_ATTEMPTS ? 1 : 0;
  await db.query(
    `UPDATE ${table} SET attempts = ?, last_error = ?, claimed_at = NULL, dead = ? WHERE id = ?`,
    [attempts, String(errorMessage || 'send failed').slice(0, 500), dead, row.id],
  );
  await errorLogger.log({
    level: 'error',
    guildId: row.guild_id || null,
    commandName: 'schedule',
    message: `Scheduled ${table === 'scheduled_messages' ? 'message' : 'reminder'} #${row.id} failed to send (attempt ${attempts}/${MAX_ATTEMPTS}${dead ? ' — dead-lettered, will not retry' : ''}): ${errorMessage}`,
    context: { table, rowId: row.id },
  }).catch(() => {});
}

async function checkDue(client) {
  if (!db.isEnabled()) return;

  // --- Scheduled messages ---
  const dueMessages = await db.query(
    "SELECT * FROM scheduled_messages WHERE sent = 0 AND dead = 0 AND send_at <= NOW() AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL 5 MINUTE) ORDER BY send_at LIMIT 20",
  ) || [];
  for (const row of dueMessages) {
    if (!(await claimRow('scheduled_messages', row.id))) continue; // another shard claimed it
    let failure = null;
    try {
      const channel = await client.channels.fetch(row.channel_id).catch(() => null);
      if (!channel?.isTextBased()) {
        failure = 'Channel not found or not text-based.';
      } else if (row.embed_json) {
        const embedData = parseJsonColumn(row.embed_json);
        if (embedData) {
          await channel.send({ content: row.content || undefined, embeds: [EmbedBuilder.from(embedData)] });
        } else if (row.content) {
          await channel.send({ content: row.content });
        } else {
          failure = 'embed_json is not valid JSON and there is no text content to send.';
        }
      } else if (row.content) {
        await channel.send({ content: row.content });
      } else {
        failure = 'Nothing to send: no content and no embed.';
      }
    } catch (err) {
      failure = err?.message || String(err);
    }
    if (failure) await markFailed('scheduled_messages', row, failure);
    else await markSent('scheduled_messages', row.id);
  }

  // --- Reminders ---
  const dueReminders = await db.query(
    "SELECT * FROM reminders WHERE sent = 0 AND dead = 0 AND remind_at <= NOW() AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL 5 MINUTE) ORDER BY remind_at LIMIT 20",
  ) || [];
  for (const row of dueReminders) {
    if (!(await claimRow('reminders', row.id))) continue; // another shard claimed it
    let delivered = false;
    let failure = null;
    try {
      const user = await client.users.fetch(row.user_id).catch(() => null);
      if (user) {
        await user.send({ embeds: [infoEmbed('⏰ Reminder', row.text)] });
        delivered = true;
      } else {
        failure = 'User not found.';
      }
    } catch (err) {
      failure = `DM failed: ${err?.message || err}`;
    }
    if (!delivered && row.channel_id) {
      // DMs closed — fall back to the channel where it was set.
      try {
        const channel = await client.channels.fetch(row.channel_id).catch(() => null);
        if (channel?.isTextBased()) {
          await channel.send({ content: `<@${row.user_id}>`, embeds: [infoEmbed('⏰ Reminder', `${row.text}\n\n*(Your DMs are closed, so this was posted here instead.)`)] });
          delivered = true;
          failure = null;
        } else {
          failure = 'DM failed and fallback channel not found or not text-based.';
        }
      } catch (err) {
        failure = `DM failed and channel fallback failed: ${err?.message || err}`;
      }
    }
    if (delivered) await markSent('reminders', row.id);
    else await markFailed('reminders', row, failure || 'Delivery failed for an unknown reason.');
  }
}

function startScheduler(client) {
  if (started) return;
  started = true;
  setInterval(() => checkDue(client).catch(() => {}), 60_000);
}

module.exports = { startScheduler, checkDue, MAX_ATTEMPTS, CLAIM_TTL_MS };
