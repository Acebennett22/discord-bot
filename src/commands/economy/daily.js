const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { getBalance, addCoins, randInt, cooldownRemaining, formatRemaining } = require('../../utils/economy');
const { getPremiumSettings } = require('../../utils/premiumSettings');
const { getGuildSettings } = require('../../utils/guildSettings');
const { recordDailyClaim, streakBonus, milestoneFor } = require('../../utils/streaks');
const inv = require('../../utils/inventory');
const { ephemeralReplies } = require('../../utils/ephemeral');
const { isOwner } = require('../../utils/ownerCheck');

// Daily loot table (on top of the coin reward — see README "Daily items"):
//   50.0%  +50–150 bonus coins
//   25.0%  Common Crate
//   15.0%  Lucky Coin (consumable, /use for 50–200 coins)
//    7.0%  Rare Crate
//    2.5%  Legendary Crate
//    0.5%  2,500-coin jackpot
async function grantDailyLoot(interaction, emoji, name) {
  await inv.ensureDefaultItems(interaction.guildId);
  const roll = randInt(1, 1000);
  if (roll <= 500) {
    const bonus = randInt(50, 150);
    await addCoins(interaction.guildId, interaction.user.id, bonus, 'daily_bonus', 'Daily loot: bonus coins');
    return `Plus a bonus **${emoji} ${bonus} ${name}**!`;
  }
  if (roll <= 750) return grantItem(interaction, 'Common Crate');
  if (roll <= 900) return grantItem(interaction, 'Lucky Coin');
  if (roll <= 970) return grantItem(interaction, 'Rare Crate');
  if (roll <= 995) return grantItem(interaction, 'Legendary Crate');
  await addCoins(interaction.guildId, interaction.user.id, 2500, 'daily_bonus', 'Daily loot: JACKPOT');
  return `🎉 **JACKPOT!** Plus **${emoji} 2,500 ${name}**!`;
}

async function grantItem(interaction, itemName) {
  const item = await inv.getShopItemByName(interaction.guildId, itemName);
  if (!item) return 'Plus a mystery reward that vanished into the void (shop item missing).';
  await inv.addItem(interaction.guildId, interaction.user.id, item.id, 1);
  await db.query('INSERT INTO economy_transactions (guild_id, user_id, amount, type, reason) VALUES (?, ?, ?, ?, ?)',
    [interaction.guildId, interaction.user.id, 0, 'daily_item', `Daily loot: ${item.name}`]);
  const verb = item.type === 'crate' ? 'Open it with /economy open-crate!' : item.type === 'consumable' ? 'Use it with /economy use!' : 'See /economy inventory!';
  return `Plus a ${inv.itemLabel(item)}! ${verb}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('daily')
    .setDescription('Claim your daily coins (once every 24 hours).'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Economy only works in a server.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Economy offline', 'The database is not connected, so daily rewards are unavailable right now.')] });
    const settings = await getPremiumSettings(interaction.guildId);
    const emoji = settings.economyCurrencyEmoji || '🪙';
    const name = settings.economyCurrencyName || 'coins';
    const bal = await getBalance(interaction.guildId, interaction.user.id);
    const owner = isOwner(interaction.user.id); // owner override (2.2.29): no daily cooldown
    const remaining = owner ? 0 : cooldownRemaining(bal.last_daily, 24 * 60 * 60_000);
    if (remaining > 0) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Daily already claimed', `Come back in **${formatRemaining(remaining)}** for your next daily reward.`)] });
    }
    const amount = randInt(settings.economyDailyMin, settings.economyDailyMax);
    // Atomic claim: only the invocation whose UPDATE flips last_daily
    // proceeds — a concurrent /daily loses the race here instead of
    // paying twice. The pre-check above is only the friendly message.
    const claimed = await db.query(
      owner
        ? 'UPDATE economy_users SET last_daily = NOW() WHERE guild_id = ? AND user_id = ?'
        : 'UPDATE economy_users SET last_daily = NOW() WHERE guild_id = ? AND user_id = ? AND (last_daily IS NULL OR last_daily <= NOW() - INTERVAL 24 HOUR)',
      [interaction.guildId, interaction.user.id],
    );
    if (!claimed || claimed.affectedRows !== 1) {
      const fresh = await getBalance(interaction.guildId, interaction.user.id);
      const left = cooldownRemaining(fresh?.last_daily, 24 * 60 * 60_000);
      return interaction.reply({ephemeral, embeds: [errorEmbed('Daily already claimed', left > 0 ? `Come back in **${formatRemaining(left)}** for your next daily reward.` : 'Your daily reward was already claimed — try again.')] });
    }
    const paid = await addCoins(interaction.guildId, interaction.user.id, amount, 'daily', 'Daily reward');
    if (!paid) {
      // The claim stamped but the pay failed — roll the claim back so
      // the user can retry instead of losing the day.
      await db.query('UPDATE economy_users SET last_daily = ? WHERE guild_id = ? AND user_id = ?', [bal.last_daily || null, interaction.guildId, interaction.user.id]);
      return interaction.reply({ephemeral, embeds: [errorEmbed('Daily failed', 'Could not pay your daily reward — the database hiccuped. Try again.')] });
    }
    // Daily streak (1.6.3): consecutive days scale the reward.
    const gSettings = await getGuildSettings(interaction.guildId).catch(() => null);
    const { streak, best } = await recordDailyClaim(interaction.guildId, interaction.user.id);
    const bonus = streakBonus(streak, gSettings?.streakBonusPerDay ?? 25);
    if (bonus > 0) await addCoins(interaction.guildId, interaction.user.id, bonus, 'daily_streak', `Daily streak bonus (${streak} days)`);
    const milestone = milestoneFor(streak, gSettings?.streakMilestoneBonuses);
    let milestoneText = '';
    if (milestone) {
      const item = await inv.getShopItemByName(interaction.guildId, milestone).catch(() => null);
      if (item) {
        await inv.addItem(interaction.guildId, interaction.user.id, item.id, 1);
        milestoneText = `\n🏆 **${streak}-day streak milestone!** You earned a ${inv.itemLabel(item)}!`;
      }
    }
    const loot = await grantDailyLoot(interaction, emoji, name);
    return interaction.reply({ephemeral, embeds: [successEmbed('Daily reward', `${emoji} You claimed **${amount} ${name}**!${bonus > 0 ? `\n🔥 **${streak}-day streak** (+${bonus} ${name} bonus, best: ${best})` : ''}${milestoneText}\n${loot}\nCome back tomorrow for more.`)]  });
  },
};
