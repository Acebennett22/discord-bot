// Giveaways: button entry (one entry per user), timer checks for ended
// giveaways, random winner pick, announcement + winner DM.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./database');
const { successEmbed } = require('./embeds');

function parseDuration(str) {
  const m = /^(\d+)([smhd])$/.exec(String(str).trim().toLowerCase());
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const mult = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]];
  return n * mult;
}

function giveawayEmbed(giveaway, entrants = 0, hasBoosterRole = false) {
  const reqs = [
    giveaway.required_role_id ? `Requires the <@&${giveaway.required_role_id}> role` : null,
    giveaway.min_days_in_server !== null && giveaway.min_days_in_server !== undefined ? `Requires ${giveaway.min_days_in_server}+ days in the server` : null,
    giveaway.min_level !== null && giveaway.min_level !== undefined ? `Requires leveling level ${giveaway.min_level}+` : null,
  ].filter(Boolean);
  const bonus = [
    giveaway.bonus_role_id ? `Holders of <@&${giveaway.bonus_role_id}> get +${giveaway.bonus_entries || 1} bonus entries` : null,
    // L-26: the Nitro line is only true when the guild actually has a
    // booster role configured (computeBonusEntries only grants the +1
    // then). The old `bonus_role_id || bonus_entries ? ...` showed it
    // for any bonus at all — a promise nobody received.
    hasBoosterRole ? 'Nitro boosters get +1 bonus entry' : null,
  ].filter(Boolean);
  return new EmbedBuilder()
    .setColor(0xffd700)
    .setTitle(`🎉 Giveaway: ${giveaway.prize}`)
    .setDescription(`Click **🎉 Enter** below to join!\n\n**Winners:** ${giveaway.winners_count}\n**Entries:** ${entrants}\n**Ends:** <t:${Math.floor(new Date(giveaway.ends_at).getTime() / 1000)}:R>${reqs.length ? `\n\n**Requirements:** ${reqs.join(' · ')}` : ''}${bonus.length ? `\n\n**Bonus entries:** ${bonus.join(' · ')}` : ''}`)
    .setTimestamp(new Date(giveaway.ends_at));
}

function enterRow(giveawayId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`giveaway_enter:${giveawayId}`).setLabel('🎉 Enter').setStyle(ButtonStyle.Primary),
  );
}

function pickWinners(entrants, count) {
  const pool = [...entrants];
  const winners = [];
  while (pool.length && winners.length < count) {
    winners.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }
  return winners;
}

// Weighted draw (1.12.4): each entrant holds 1 + bonus entries. `weights`
// is [{ userId, entries }]; a winner's tickets are removed after winning,
// so one person can never win twice in the same draw.
function pickWeightedWinners(weights, count, rand = Math.random) {
  const pool = weights.filter((w) => w.entries > 0).map((w) => ({ ...w }));
  const winners = [];
  while (pool.length && winners.length < count) {
    const total = pool.reduce((s, w) => s + w.entries, 0);
    let roll = rand() * total;
    let idx = 0;
    for (; idx < pool.length; idx++) {
      roll -= pool[idx].entries;
      if (roll < 0) break;
    }
    if (idx >= pool.length) idx = pool.length - 1;
    winners.push(pool[idx].userId);
    pool.splice(idx, 1);
  }
  return winners;
}

// Bonus entries for one entrant (1.12.4): +N for holding the giveaway's
// bonus role, +1 for being a Nitro booster when the guild has a booster
// role configured. Returns { bonus, reasons[] }.
async function computeBonusEntries(giveaway, member) {
  let bonus = 0;
  const reasons = [];
  if (giveaway.bonus_role_id && member.roles.cache.has(giveaway.bonus_role_id)) {
    const n = giveaway.bonus_entries || 1;
    bonus += n;
    reasons.push(`+${n} for the <@&${giveaway.bonus_role_id}> role`);
  }
  if (member.premiumSince) {
    const { getGuildSettings } = require('./guildSettings');
    const settings = await getGuildSettings(member.guild.id).catch(() => null);
    if (settings?.boosterRoleId) {
      bonus += 1;
      reasons.push('+1 Nitro booster');
    }
  }
  return { bonus, reasons };
}

async function recordBonusEntry(giveawayId, userId, bonus, reason) {
  if (!bonus) return;
  await db.query(
    'INSERT INTO giveaway_bonus (giveaway_id, user_id, bonus_entries, reason) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE bonus_entries = VALUES(bonus_entries), reason = VALUES(reason)',
    [giveawayId, userId, bonus, reason || null],
  );
}

async function getEntryWeights(giveawayId) {
  const entrants = await db.query('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?', [giveawayId]) || [];
  const bonuses = await db.query('SELECT user_id, bonus_entries FROM giveaway_bonus WHERE giveaway_id = ?', [giveawayId]) || [];
  const bonusByUser = new Map(bonuses.map((b) => [b.user_id, b.bonus_entries]));
  return entrants.map((e) => ({ userId: e.user_id, entries: 1 + (bonusByUser.get(e.user_id) || 0) }));
}

// M-37: winners are persisted per giveaway so a reroll can exclude them.
async function getGiveawayWinners(giveawayId) {
  const rows = await db.query('SELECT user_id FROM giveaway_winners WHERE giveaway_id = ?', [giveawayId]) || [];
  return rows.map((r) => r.user_id);
}

async function recordGiveawayWinners(giveawayId, winnerIds) {
  for (const userId of winnerIds) {
    await db.query('INSERT IGNORE INTO giveaway_winners (giveaway_id, user_id) VALUES (?, ?)', [giveawayId, userId]);
  }
}

// Giveaway ids with an end/reroll in flight (single-process guard — the
// DB claim in endGiveaway is the cross-shard one).
const endingGiveaways = new Set();

async function endGiveaway(client, giveaway, { reroll = false } = {}) {
  if (reroll) {
    // A reroll has no status transition to claim (the row is already
    // 'ended'), so the in-flight set is the guard against two staff
    // re-rolling the same giveaway at once.
    if (endingGiveaways.has(giveaway.id)) return null;
    endingGiveaways.add(giveaway.id);
  } else {
    // H-20: claim first — only the run whose UPDATE flips active ->
    // ended proceeds. A checker tick or a manual /giveaway end racing
    // this one gets affectedRows 0 and returns null instead of
    // announcing/DMing the winners a second time.
    const claimed = await db.queryDetailed("UPDATE giveaways SET status = 'ended' WHERE id = ? AND status = 'active'", [giveaway.id]);
    if (!claimed || claimed.error || claimed.rows?.affectedRows !== 1) return null;
  }
  try {
    const weights = await getEntryWeights(giveaway.id);
    let pool = weights;
    if (reroll) {
      // M-37: exclude previous winners from the reroll pool — falling
      // back to the full pool only if everyone has already won.
      const previous = new Set(await getGiveawayWinners(giveaway.id));
      const fresh = weights.filter((w) => !previous.has(w.userId));
      if (fresh.length) pool = fresh;
    }
    const winnerIds = pickWeightedWinners(pool, giveaway.winners_count);
    // Record before announcing, so a second reroll (or a retry after a
    // failed announcement) still excludes these winners.
    await recordGiveawayWinners(giveaway.id, winnerIds);
    const channel = await client.channels.fetch(giveaway.channel_id).catch(() => null);
    const winnersText = winnerIds.length ? winnerIds.map((id) => `<@${id}>`).join(', ') : 'No entries — no winner.';
    if (channel?.isTextBased()) {
      await channel.send({
        content: winnerIds.length ? `🎉 **Giveaway ended!** Congratulations ${winnersText} — you won **${giveaway.prize}**!` : `🎉 Giveaway for **${giveaway.prize}** ended with no entries.`,
        embeds: [new EmbedBuilder().setColor(0xffd700).setTitle(`Giveaway ${reroll ? 're-rolled' : 'ended'}: ${giveaway.prize}`).setDescription(`**Winner(s):** ${winnersText}`)],
      }).catch(() => {});
      // DM winners if possible.
      for (const id of winnerIds) {
        const user = await client.users.fetch(id).catch(() => null);
        if (user) await user.send({ embeds: [successEmbed('You won!', `🎉 You won **${giveaway.prize}** in ${channel.guild?.name || 'a server'}!`)] }).catch(() => {});
      }
    }
    return winnerIds;
  } finally {
    if (reroll) endingGiveaways.delete(giveaway.id);
  }
}

let checking = false; // in-flight guard for the 30s checker itself

async function checkEndedGiveaways(client) {
  if (!db.isEnabled() || checking) return;
  checking = true;
  try {
    const rows = await db.query("SELECT * FROM giveaways WHERE status = 'active' AND ends_at <= NOW()");
    for (const g of rows || []) {
      if (endingGiveaways.has(g.id)) continue;
      endingGiveaways.add(g.id);
      try {
        await endGiveaway(client, g);
      } catch (e) {
        console.warn('[giveaway] end failed:', e.message);
      } finally {
        endingGiveaways.delete(g.id);
      }
    }
  } finally {
    checking = false;
  }
}

function startGiveawayChecker(client) {
  setInterval(() => checkEndedGiveaways(client).catch(() => {}), 30_000);
}

module.exports = { parseDuration, giveawayEmbed, enterRow, pickWinners, pickWeightedWinners, computeBonusEntries, recordBonusEntry, getEntryWeights, getGiveawayWinners, recordGiveawayWinners, endGiveaway, checkEndedGiveaways, startGiveawayChecker };
