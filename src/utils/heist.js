// Economy heist — a group gamble. One player starts a heist with a bet;
// others join with a button within 60 seconds. Success chance is 40% +
// 10% per extra crew member (cap 90%). Success: everyone gets their bet
// back x2. Failure: everyone loses their bet. Bets use the wallet balance.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./database');
const config = require('./config');
const { getBalance, addCoins } = require('./economy');
const { infoEmbed, successEmbed, errorEmbed } = require('./embeds');
const errorLogger = require('./errorLogger');

const HEIST_WINDOW_MS = 60_000;
const HEIST_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour per user.

const activeHeists = new Map(); // heistId -> { guildId, channelId, messageId, bet, members: Set, timer }
const cooldowns = new Map(); // userId -> timestamp of last heist

function heistLimits() {
  const eco = config.economy || {};
  return { min: eco.heistMinBet ?? 50, max: eco.heistMaxBet ?? 5000 };
}

function successChance(memberCount) {
  return Math.min(90, 40 + 10 * Math.max(0, memberCount - 1));
}

// Pure logic, stub-testable: resolve a heist from crew size + a roll 0-99.
function resolveHeist(memberCount, roll) {
  return roll < successChance(memberCount);
}

// members_json may come back from MySQL as a parsed array (JSON column)
// or a string — normalize either way.
function parseMembers(raw) {
  if (Array.isArray(raw)) return raw.filter((id) => typeof id === 'string');
  try { const parsed = JSON.parse(raw || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}

// Debit one buy-in and record the payer in the heist row, atomically:
// the balance row and the heist row are locked in one transaction, so a
// member is only ever listed in members_json when their buy-in actually
// landed — the startup sweep can then refund exactly the listed members.
async function deductBuyIn(guildId, userId, bet, heistId) {
  try {
    const res = await db.withTransaction(async (q) => {
      const [heistRow] = await q('SELECT members_json FROM heists WHERE id = ? FOR UPDATE', [heistId]);
      if (!heistRow) return { ok: false, error: 'Heist not found.' };
      const members = parseMembers(heistRow.members_json);
      if (members.includes(userId)) return { ok: false, error: "You're already in this heist!" };
      const [balRow] = await q('SELECT balance FROM economy_users WHERE guild_id = ? AND user_id = ? FOR UPDATE', [guildId, userId]);
      if (!balRow || balRow.balance < bet) return { ok: false, error: `You need ${bet} coins in your wallet to join (you have ${balRow?.balance ?? 0}).` };
      await q('UPDATE economy_users SET balance = balance - ? WHERE guild_id = ? AND user_id = ?', [bet, guildId, userId]);
      await q('INSERT INTO economy_transactions (guild_id, user_id, amount, type, reason) VALUES (?, ?, ?, ?, ?)',
        [guildId, userId, -bet, 'heist_bet', 'Heist buy-in']);
      members.push(userId);
      await q('UPDATE heists SET members_json = ? WHERE id = ?', [JSON.stringify(members), heistId]);
      return { ok: true };
    });
    return res || { ok: false, error: 'Database unavailable — the economy is offline right now.' };
  } catch {
    return { ok: false, error: 'Database unavailable — the buy-in did not go through.' };
  }
}

async function startHeist(interaction, bet) {
  const { min, max } = heistLimits();
  if (bet < min || bet > max) return { ok: false, error: `Heist bets must be between ${min} and ${max} coins.` };
  const last = cooldowns.get(interaction.user.id) || 0;
  if (Date.now() - last < HEIST_COOLDOWN_MS) {
    const mins = Math.ceil((HEIST_COOLDOWN_MS - (Date.now() - last)) / 60_000);
    return { ok: false, error: `You're on heist cooldown — try again in about ${mins} minutes.` };
  }
  const bal = await getBalance(interaction.guildId, interaction.user.id);
  if (!bal) return { ok: false, error: 'Database unavailable — the economy is offline right now.' };
  if (bal.balance < bet) return { ok: false, error: `You only have ${bal.balance} coins in your wallet.` };
  // 1. Persist the heist row FIRST, with an empty member list: only
  //    members whose buy-in landed are ever listed, so the startup
  //    sweep can only refund money that was really taken.
  const rows = await db.query(
    'INSERT INTO heists (guild_id, channel_id, bet, members_json, status) VALUES (?, ?, ?, ?, ?)',
    [interaction.guildId, interaction.channelId, bet, JSON.stringify([]), 'forming'],
  );
  const heistId = rows?.insertId;
  if (!heistId) return { ok: false, error: 'Could not start the heist — try again.' };
  // 2. Post the join message — this can fail (no send permission) and
  //    nothing has been charged yet, so there is nothing to refund.
  const embed = infoEmbed('💰 Heist forming!',
    `<@${interaction.user.id}> is planning a heist — buy-in **${bet} coins**.\n\nJoin within 60 seconds! Success chance grows with the crew: **${successChance(1)}%** with 1 member, +10% per extra member (max 90%).\n\nCrew so far (1): <@${interaction.user.id}>`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`heist_join:${heistId}`).setLabel('Join the heist').setStyle(ButtonStyle.Success).setEmoji('💰'),
  );
  let msg;
  try {
    msg = await interaction.channel.send({ embeds: [embed], components: [row] });
  } catch {
    await db.query("UPDATE heists SET status = 'failed' WHERE id = ?", [heistId]);
    return { ok: false, error: 'Could not post the heist message — check I can send messages in this channel.' };
  }
  // 3. Deduct the bet LAST (debit + member record in one transaction).
  //    If it fails, the message is removed and the row marked failed —
  //    no money moved, so there is nothing to refund.
  const deducted = await deductBuyIn(interaction.guildId, interaction.user.id, bet, heistId);
  if (!deducted.ok) {
    await msg.delete().catch(() => {});
    await db.query("UPDATE heists SET status = 'failed' WHERE id = ?", [heistId]);
    return { ok: false, error: deducted.error || 'Could not take your bet — try again.' };
  }
  cooldowns.set(interaction.user.id, Date.now());
  const heist = { id: heistId, guildId: interaction.guildId, channelId: interaction.channelId, messageId: msg.id, bet, members: new Set([interaction.user.id]) };
  heist.timer = setTimeout(() => finishHeist(interaction.client, heist).catch((e) => errorLogger.log({ level: 'error', guildId: heist.guildId, commandName: 'heist', message: `Heist finish failed: ${e.message}`, stack: e.stack })), HEIST_WINDOW_MS);
  activeHeists.set(heistId, heist);
  return { ok: true, heistId, messageId: msg.id };
}

async function joinHeist(interaction, heistId) {
  const heist = activeHeists.get(heistId);
  if (!heist) return { ok: false, error: 'That heist has already started or ended.' };
  if (heist.members.has(interaction.user.id)) return { ok: false, error: "You're already in this heist!" };
  const last = cooldowns.get(interaction.user.id) || 0;
  if (Date.now() - last < HEIST_COOLDOWN_MS) return { ok: false, error: "You're on heist cooldown — sit this one out." };
  const bal = await getBalance(heist.guildId, interaction.user.id);
  if (!bal) return { ok: false, error: 'Database unavailable — the economy is offline right now.' };
  if (bal.balance < heist.bet) return { ok: false, error: `You need ${heist.bet} coins in your wallet to join (you have ${bal.balance}).` };
  // Debit + member record in one transaction (see deductBuyIn): the
  // in-memory check above is only a fast path — the transaction
  // re-checks membership and balance on locked rows, so a double-click
  // can no longer pay twice for one seat.
  const deducted = await deductBuyIn(heist.guildId, interaction.user.id, heist.bet, heist.id);
  if (!deducted.ok) return { ok: false, error: deducted.error || 'Could not take your bet — try again.' };
  cooldowns.set(interaction.user.id, Date.now());
  heist.members.add(interaction.user.id);
  const channel = interaction.guild.channels.cache.get(heist.channelId)
    || await interaction.guild.channels.fetch(heist.channelId).catch(() => null);
  const msg = channel ? await channel.messages.fetch(heist.messageId).catch(() => null) : null;
  if (msg) {
    const crew = [...heist.members].map((id) => `<@${id}>`).join(', ');
    await msg.edit({ embeds: [infoEmbed('💰 Heist forming!',
      `Buy-in **${heist.bet} coins**. Join within 60 seconds!\n\nSuccess chance with this crew: **${successChance(heist.members.size)}%**.\n\nCrew (${heist.members.size}): ${crew}`)] }).catch(() => {});
  }
  return { ok: true, bet: heist.bet };
}

async function finishHeist(client, heist) {
  activeHeists.delete(heist.id);
  const roll = Math.floor(Math.random() * 100);
  const success = resolveHeist(heist.members.size, roll);
  const members = [...heist.members];
  if (success) {
    for (const id of members) await addCoins(heist.guildId, id, heist.bet * 2, 'heist_win', 'Heist success payout');
  }
  await db.query('UPDATE heists SET status = ? WHERE id = ?', [success ? 'success' : 'failed', heist.id]);
  const guild = client.guilds.cache.get(heist.guildId) || await client.guilds.fetch(heist.guildId).catch(() => null);
  const channel = guild?.channels.cache.get(heist.channelId) || await guild?.channels.fetch(heist.channelId).catch(() => null);
  const msg = channel ? await channel.messages.fetch(heist.messageId).catch(() => null) : null;
  const crew = members.map((id) => `<@${id}>`).join(', ');
  const embed = success
    ? successEmbed('💰 Heist succeeded!', `The crew pulled it off! (${successChance(members.length)}% chance, rolled ${roll}.)\n\n${crew}\nEach member gets **${heist.bet * 2} coins** (bet back x2).`)
    : errorEmbed('💰 Heist failed!', `The crew got caught! (${successChance(members.length)}% chance, rolled ${roll}.)\n\n${crew}\nEveryone lost their **${heist.bet} coin** buy-in.`);
  if (msg) await msg.edit({ embeds: [embed], components: [] }).catch(() => {});
  else if (channel) await channel.send({ embeds: [embed] }).catch(() => {});
}

// Startup sweep (H-07): a restart during the 60-second forming window
// leaves heist rows stuck in 'forming' with the in-memory lobby gone.
// members_json lists exactly the members whose buy-in landed (see
// deductBuyIn), so refund exactly those members, mark the row
// 'refunded', and post a best-effort note in the channel. Heists whose
// row was created but whose buy-in never landed list no members and
// refund nothing — no money was taken. Run once from ready.js.
async function sweepOrphanedHeists(client) {
  if (!db.isEnabled()) return { heists: 0, refunded: 0 };
  const rows = await db.query("SELECT * FROM heists WHERE status = 'forming'");
  let heists = 0;
  let refunded = 0;
  for (const row of rows || []) {
    const members = parseMembers(row.members_json);
    for (const memberId of members) {
      const paid = await addCoins(row.guild_id, memberId, row.bet, 'heist_refund', `Heist #${row.id} refunded — the bot restarted while it was forming`);
      if (paid) refunded++;
    }
    await db.query("UPDATE heists SET status = 'refunded' WHERE id = ? AND status = 'forming'", [row.id]);
    heists++;
    try {
      const channel = await client.channels.fetch(row.channel_id).catch(() => null);
      if (channel?.isTextBased()) {
        await channel.send({ embeds: [infoEmbed('💰 Heist refunded', `Heist #${row.id} never ran — the bot restarted while it was forming. Buy-ins (${row.bet} coins each) have been refunded${members.length ? ` to ${members.map((id) => `<@${id}>`).join(', ')}` : ''}.`)] }).catch(() => {});
      }
    } catch {}
  }
  if (heists) console.log(`[heists] Swept ${heists} orphaned forming heist(s), refunded ${refunded} buy-in(s).`);
  return { heists, refunded };
}

module.exports = { activeHeists, cooldowns, heistLimits, successChance, resolveHeist, startHeist, joinHeist, finishHeist, sweepOrphanedHeists, HEIST_WINDOW_MS };
