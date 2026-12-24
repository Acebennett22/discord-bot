const { Events, ActivityType } = require('discord.js');
const config = require('../utils/config');
const { updateServerStats } = require('../utils/serverStats');
const { startStreamChecker } = require('../utils/streamNotifier');
const { startGiveawayChecker } = require('../utils/giveaways');
const { sweepOrphanedHeists } = require('../utils/heist');
const { startGameServerChecker } = require('../utils/gameServers');
const { initInviteTracker } = require('../utils/inviteTracker');
const { startBackupSchedule } = require('../../scripts/backup-db');
const { reapplyAllIdentities } = require('../utils/botIdentity');
const { loadGuildPrefixes } = require('../utils/guildPrefixes');
const { announceStartup, notifyError, setBotLogClient } = require('../utils/botLogs');
const { sweepBlacklistedGuilds } = require('../utils/blacklist');
const { startNorseDaily } = require('../utils/norseDaily');
const { setErrorListener } = require('../utils/errorLogger');

// 2.0.0 (M-05): each starter runs in its own try/catch — one failing
// subsystem (e.g. an invalid backups.time) must not skip the rest of
// startup or reject the whole ClientReady handler.
function safeStart(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.catch === 'function') {
      result.catch((err) => console.error(`[ready] ${name} failed:`, err?.message || err));
    }
  } catch (err) {
    console.error(`[ready] ${name} failed:`, err?.message || err);
  }
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    const shardInfo = client.shard ? ` (shard ${client.shard.ids.join(',')} of ${client.shard.count})` : ' (unsharded)';
    console.log(`✅ Logged in as ${client.user.tag} — in ${client.guilds.cache.size} server(s)${shardInfo}.`);
    safeStart('setActivity', () => client.user.setActivity('/utility ping • /music play • /utility help', { type: ActivityType.Listening }));
    // Live server-stats refresh (per-guild, only on the shard owning the guild).
    safeStart('serverStats interval', () => {
      const intervalMs = (config.serverStats?.updateIntervalMinutes || 10) * 60_000;
      setInterval(() => {
        for (const guild of client.guilds.cache.values()) {
          updateServerStats(guild).catch(() => {});
        }
      }, intervalMs);
    });
    // Live stream notifications (5-min polling; missing platform creds = skipped).
    safeStart('stream checker', () => startStreamChecker(client));
    // Giveaway end checker (every 30s).
    safeStart('giveaway checker', () => startGiveawayChecker(client));
    // Heists orphaned by a restart (status 'forming', in-memory lobby
    // gone): refund the buy-ins. Polls/tickets/trades have their own
    // startup sweeps elsewhere. Wrapped like every other starter (M-05):
    // a bare .catch() call would abort the rest of startup if the call
    // itself ever threw synchronously.
    safeStart('heist sweep', () => sweepOrphanedHeists(client));
    // Game server status checker (every gameServers.checkIntervalMinutes).
    safeStart('game server checker', () => startGameServerChecker(client));
    // Invite tracker: prime the per-guild invite caches.
    safeStart('invite tracker', () => initInviteTracker(client));
    // Per-server bot identity (1.16.8): reapply each guild's stored
    // nickname/avatar. Per-shard: a shard only sees its own guilds.
    // Failures are logged per guild inside the util, never thrown.
    safeStart('bot identities', () => reapplyAllIdentities(client));
    // Per-guild command prefix (1.16.8): load every guild's prefix into
    // memory at startup. Config only for now — slash commands are
    // unchanged and the bot does not respond to prefix commands yet.
    safeStart('guild prefixes', () => loadGuildPrefixes());
    // Startup bot-log announcements to each guild's master log channel.
    safeStart('startup bot logs', () => { setErrorListener(notifyError); return announceStartup(client); });
    // Blacklist sweep (2.2.29): leave blacklisted guilds on startup, then
    // every 60s so a dashboard/owner-command blacklist lands without a
    // restart. Leaves are logged by guildDelete. Per-shard: a shard only
    // sees (and leaves) its own guilds.
    safeStart('blacklist sweep', () => {
      setBotLogClient(client);
      const sweep = () => sweepBlacklistedGuilds(client)
        .then((left) => { for (const g of left) console.log(`[blacklist] Left blacklisted guild ${g.name} (${g.id}).`); })
        .catch((err) => console.error('[blacklist] Sweep failed:', err?.message || err));
      sweep();
      setInterval(sweep, 60_000).unref?.();
    });
    safeStart('norse daily verse', () => startNorseDaily(client));
    // Daily DB backup (node-cron, default 03:00, 30-day retention).
    safeStart('backup schedule', () => startBackupSchedule());
  },
};
