const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { getBalance, addCoins, randInt, cooldownRemaining, formatRemaining, WORK_JOBS } = require('../../utils/economy');
const { getPremiumSettings } = require('../../utils/premiumSettings');
const { isOwner } = require('../../utils/ownerCheck');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('work')
    .setDescription('Work a shift and earn coins (once per hour).'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.guild) return interaction.reply({ephemeral, embeds: [errorEmbed('Server only', 'Economy only works in a server.')] });
    if (!db.isEnabled()) return interaction.reply({ephemeral, embeds: [errorEmbed('Economy offline', 'The database is not connected, so work is unavailable right now.')] });
    const settings = await getPremiumSettings(interaction.guildId);
    const emoji = settings.economyCurrencyEmoji || '🪙';
    const name = settings.economyCurrencyName || 'coins';
    const bal = await getBalance(interaction.guildId, interaction.user.id);
    const owner = isOwner(interaction.user.id); // owner override (2.2.29): no work cooldown
    const remaining = owner ? 0 : cooldownRemaining(bal.last_work, 60 * 60_000);
    if (remaining > 0) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Still on break', `You can work again in **${formatRemaining(remaining)}**.`)] });
    }
    // Work jobs (1.12.3): a member's chosen job sets the payout + flavor.
    const { getUserJob, jobPayout } = require('../../utils/workJobs');
    const userJob = await getUserJob(interaction.guildId, interaction.user.id).catch(() => null);
    const amount = userJob ? jobPayout(userJob) : randInt(settings.economyWorkMin, settings.economyWorkMax);
    const job = userJob ? userJob.flavor_text : WORK_JOBS[Math.floor(Math.random() * WORK_JOBS.length)];
    const jobLine = userJob ? ` as a **${userJob.name}**` : '';
    // Atomic claim, same shape as /daily: only the invocation whose
    // UPDATE flips last_work proceeds — a concurrent /work loses here.
    const claimed = await db.query(
      owner
        ? 'UPDATE economy_users SET last_work = NOW() WHERE guild_id = ? AND user_id = ?'
        : 'UPDATE economy_users SET last_work = NOW() WHERE guild_id = ? AND user_id = ? AND (last_work IS NULL OR last_work <= NOW() - INTERVAL 1 HOUR)',
      [interaction.guildId, interaction.user.id],
    );
    if (!claimed || claimed.affectedRows !== 1) {
      const fresh = await getBalance(interaction.guildId, interaction.user.id);
      const left = cooldownRemaining(fresh?.last_work, 60 * 60_000);
      return interaction.reply({ephemeral, embeds: [errorEmbed('Still on break', left > 0 ? `You can work again in **${formatRemaining(left)}**.` : 'Your shift was already counted — try again.')] });
    }
    const paid = await addCoins(interaction.guildId, interaction.user.id, amount, 'work', `Work: ${job}`);
    if (!paid) {
      // The claim stamped but the pay failed — roll the claim back.
      await db.query('UPDATE economy_users SET last_work = ? WHERE guild_id = ? AND user_id = ?', [bal.last_work || null, interaction.guildId, interaction.user.id]);
      return interaction.reply({ephemeral, embeds: [errorEmbed('Work failed', 'Could not pay your shift — the database hiccuped. Try again.')] });
    }
    return interaction.reply({ephemeral, embeds: [successEmbed('Shift complete', `You ${job}${jobLine} and earned ${emoji} **${amount} ${name}**!` )] });
  },
};
const { ephemeralReplies } = require('../../utils/ephemeral');
