// Economy helpers: wallet + bank balances, cooldowns, transactions.
// All amounts are integers (coins). No-ops when the DB is unavailable —
// callers check the return value and tell the user the DB is down.
const db = require('./database');
const { getPremiumSettings } = require('./premiumSettings');

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function getOrCreateUser(guildId, userId) {
  const settings = await getPremiumSettings(guildId);
  const starting = settings.economyStartingBalance ?? 100;
  await db.query(
    'INSERT INTO economy_users (guild_id, user_id, balance, bank) VALUES (?, ?, ?, 0) ON DUPLICATE KEY UPDATE user_id = user_id',
    [guildId, userId, starting],
  );
  const rows = await db.query('SELECT balance, bank, last_daily, last_work FROM economy_users WHERE guild_id = ? AND user_id = ?', [guildId, userId]);
  return rows?.[0] || { balance: starting, bank: 0, last_daily: null, last_work: null };
}

async function getBalance(guildId, userId) {
  if (!db.isEnabled()) return null;
  return getOrCreateUser(guildId, userId);
}

async function addCoins(guildId, userId, amount, type, reason) {
  if (!db.isEnabled()) return null;
  await getOrCreateUser(guildId, userId);
  // Guarded debit/credit: the balance can never go below 0, and the
  // return value now means something — the updated balance on success,
  // null when the UPDATE did not land (DB error, or a debit the balance
  // no longer covers). Callers must check it before granting anything.
  // A zero amount is a no-op on the balance (an UPDATE that changes
  // nothing reports 0 affected rows) — audit it only.
  if (amount !== 0) {
    const res = await db.query(
      'UPDATE economy_users SET balance = balance + ? WHERE guild_id = ? AND user_id = ? AND balance + ? >= 0',
      [amount, guildId, userId, amount],
    );
    if (!res || res.affectedRows !== 1) return null;
  }
  // Audit trail is best-effort: a failed audit INSERT must not report
  // the (already landed) balance change as failed.
  await db.query('INSERT INTO economy_transactions (guild_id, user_id, amount, type, reason) VALUES (?, ?, ?, ?, ?)',
    [guildId, userId, amount, type, reason || null]);
  return getBalance(guildId, userId);
}

// Transfer coins between two users, atomically: both balance legs and
// both audit rows commit or roll back together, inside one transaction
// with both rows locked (SELECT ... FOR UPDATE, in a fixed user-id
// order so two opposite transfers cannot deadlock). Returns { ok, error? }.
async function transfer(guildId, fromId, toId, amount) {
  if (!db.isEnabled()) return { ok: false, error: 'Database unavailable — economy is offline right now.' };
  if (amount <= 0) return { ok: false, error: 'Amount must be more than 0.' };
  // Ensure both rows exist first (also the friendly pre-check).
  const from = await getOrCreateUser(guildId, fromId);
  if (from.balance < amount) return { ok: false, error: `You only have ${from.balance} coins in your wallet.` };
  await getOrCreateUser(guildId, toId);
  let result;
  try {
    result = await db.withTransaction(async (q) => {
      // Lock both rows in a fixed order (sorted user id) so two
      // opposite-direction transfers running at once cannot deadlock.
      const [firstId, secondId] = [fromId, toId].sort();
      const locked = {};
      for (const uid of [firstId, secondId]) {
        const [row] = await q('SELECT balance FROM economy_users WHERE guild_id = ? AND user_id = ? FOR UPDATE', [guildId, uid]);
        locked[uid] = row;
      }
      const fromRow = locked[fromId];
      if (!fromRow || fromRow.balance < amount) return { ok: false, error: `You only have ${fromRow?.balance ?? 0} coins in your wallet.` };
      await q('UPDATE economy_users SET balance = balance - ? WHERE guild_id = ? AND user_id = ?', [amount, guildId, fromId]);
      await q('UPDATE economy_users SET balance = balance + ? WHERE guild_id = ? AND user_id = ?', [amount, guildId, toId]);
      await q('INSERT INTO economy_transactions (guild_id, user_id, amount, type, reason) VALUES (?, ?, ?, ?, ?)',
        [guildId, fromId, -amount, 'pay', `Paid <@${toId}>`]);
      await q('INSERT INTO economy_transactions (guild_id, user_id, amount, type, reason) VALUES (?, ?, ?, ?, ?)',
        [guildId, toId, amount, 'pay', `Received from <@${fromId}>`]);
      return { ok: true };
    });
  } catch {
    return { ok: false, error: 'Database unavailable — the transfer did not go through.' };
  }
  return result || { ok: false, error: 'Database unavailable — economy is offline right now.' };
}

async function moveToBank(guildId, userId, amount) {
  if (!db.isEnabled()) return { ok: false, error: 'Database unavailable — economy is offline right now.' };
  if (amount <= 0) return { ok: false, error: 'Amount must be more than 0.' };
  const user = await getOrCreateUser(guildId, userId);
  if (user.balance < amount) return { ok: false, error: `You only have ${user.balance} coins in your wallet.` };
  // Guarded single statement: only moves if the wallet still covers it.
  const res = await db.query(
    'UPDATE economy_users SET balance = balance - ?, bank = bank + ? WHERE guild_id = ? AND user_id = ? AND balance >= ?',
    [amount, amount, guildId, userId, amount],
  );
  if (!res || res.affectedRows !== 1) return { ok: false, error: 'Your balance changed before the deposit went through — try again.' };
  await db.query('INSERT INTO economy_transactions (guild_id, user_id, amount, type, reason) VALUES (?, ?, ?, ?, ?)',
    [guildId, userId, amount, 'deposit', 'Wallet → bank']);
  return { ok: true };
}

async function moveFromBank(guildId, userId, amount) {
  if (!db.isEnabled()) return { ok: false, error: 'Database unavailable — economy is offline right now.' };
  if (amount <= 0) return { ok: false, error: 'Amount must be more than 0.' };
  const user = await getOrCreateUser(guildId, userId);
  if (user.bank < amount) return { ok: false, error: `You only have ${user.bank} coins in the bank.` };
  // Guarded single statement: only moves if the bank still covers it.
  const res = await db.query(
    'UPDATE economy_users SET bank = bank - ?, balance = balance + ? WHERE guild_id = ? AND user_id = ? AND bank >= ?',
    [amount, amount, guildId, userId, amount],
  );
  if (!res || res.affectedRows !== 1) return { ok: false, error: 'Your bank balance changed before the withdrawal went through — try again.' };
  await db.query('INSERT INTO economy_transactions (guild_id, user_id, amount, type, reason) VALUES (?, ?, ?, ?, ?)',
    [guildId, userId, amount, 'withdraw', 'Bank → wallet']);
  return { ok: true };
}

// Cooldown check: last is a DATETIME (or null); returns ms remaining, or 0.
function cooldownRemaining(last, cooldownMs) {
  if (!last) return 0;
  const elapsed = Date.now() - new Date(last).getTime();
  return Math.max(0, cooldownMs - elapsed);
}

function formatRemaining(ms) {
  const totalSec = Math.ceil(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

const WORK_JOBS = [
  'flipped burgers at the space diner',
  'debugged a haunted printer',
  'delivered packages across the server',
  'mined diamonds in the deep caves',
  'streamed a 12-hour gaming marathon',
  'fixed the Wi-Fi for the whole guild',
  'sold lemonade at the virtual fair',
  'walked 14 dogs at once',
  'wrote a bestselling novel about a cat',
  'guarded the treasure vault all night',
];

module.exports = {
  randInt, getBalance, getOrCreateUser, addCoins, transfer,
  moveToBank, moveFromBank, cooldownRemaining, formatRemaining, WORK_JOBS,
};
