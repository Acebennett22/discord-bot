// Premium startup: starts the scheduled-messages + reminders loop once
// the client is ready. Separate from ready.js so premium features don't
// touch the core startup path.
const { Events } = require('discord.js');
const { makeSafeStart } = require('../utils/safeStart');
const { startScheduler } = require('../utils/scheduler');
const { startPresence } = require('../utils/presence');
const { startBirthdayChecker } = require('../utils/birthdays');
const { startBumpChecker } = require('../utils/bump');
const { startAnalytics } = require('../utils/analytics');
const { startDailyTrivia } = require('../utils/dailyTrivia');
const { startMcWidgetChecker } = require('../utils/mcWidgets');
const { startTempbanTimer } = require('../utils/tempban');
const { startLotteryTimer } = require('../utils/lottery');
const { start247Checker } = require('../utils/music247');
const { startCountdownChecker } = require('../utils/countdowns');
const { startTempRoleChecker } = require('../utils/tempRoles');
const { startThreadArchiveChecker } = require('../utils/threadArchive');
const { startEventChecker } = require('../utils/scheduledEvents');
const { startSlowmodeChecker } = require('../utils/slowmode');
const { startAfkVoiceChecker } = require('../utils/afkVoice');
const { startStatusRoleSweep } = require('../utils/statusRoles');
const { startReengageChecker } = require('../utils/reengage');
const { runStartupSweep } = require('../utils/startupSweep');
const { startTempVcSweep } = require('../utils/tempvc');
const { postChangelogsOnStartup } = require('../utils/changelogPoster');

// 2.0.0 (M-05): shared startup guard — see utils/safeStart.js.
const safeStart = makeSafeStart('premiumReady');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    // Sharding (3.2.1): global-DB timer loops run on shard 0 /
    // unsharded only — on every shard they duplicate posts/DMs and
    // the lottery could double-pay. Guild-cache-scoped loops
    // (analytics, tempban, temp roles, slowmode, AFK voice, status
    // roles, re-engage, thread archive, scheduler/giveaway claims)
    // stay per-shard: the owning shard does its own guilds.
    const isPrimary = !client.shard || client.shard.ids.includes(0);
    const primaryOnly = (name, fn) => { if (isPrimary) safeStart(name, fn); };
    // 2.0.0 (L-06): resolve due work the in-memory timers lost on
    // restart (due polls, closed ticket channels, expired trades).
    if (isPrimary) await runStartupSweep(client).catch(() => {});
    // Changelog announcements (2.0.0): post a short summary of this
    // version's changelog entry in each guild's configured channel,
    // once per version per guild. safeStart: a failure here (or in the
    // poster itself) must not block the remaining starters.
    safeStart('changelog announcements', () => postChangelogsOnStartup(client));
    safeStart('scheduler', () => startScheduler(client));
    // Rotating Discord presence (global stats as the bot's status).
    safeStart('presence', () => startPresence(client));
    // Birthday announcements (hourly check, announce-hour gate inside).
    primaryOnly('birthday checker', () => startBirthdayChecker(client));
    // Bump reminders (checks every minute, reminds at 2h since last bump).
    primaryOnly('bump checker', () => startBumpChecker(client));
    // Server analytics: message-count flush + daily snapshots.
    safeStart('analytics', () => startAnalytics(client));
    // Daily trivia (1.10.2): posts each guild's question at its hour.
    primaryOnly('daily trivia', () => startDailyTrivia(client));
    // Minecraft live status widgets (every 5 min by default).
    primaryOnly('MC widget checker', () => startMcWidgetChecker(client));
    // Temporary bans: unban expired tempbans (every 5 min + once at startup).
    safeStart('tempban timer', () => startTempbanTimer(client));
    // Weekly economy lottery draw (Sundays 20:00 server-local time).
    primaryOnly('lottery timer', () => startLotteryTimer(client));
    // 24/7 music mode (1.12.1): rejoin configured voice channels, checked every minute.
    safeStart('24/7 checker', () => start247Checker(client));
    // Countdowns (1.11.3): update live countdown embeds every minute.
    primaryOnly('countdown checker', () => startCountdownChecker(client));
    // Temporary roles: remove expired roles every minute.
    safeStart('temp role checker', () => startTempRoleChecker(client));
    // Thread auto-archive: archive inactive threads every 15 minutes.
    safeStart('thread archive checker', () => startThreadArchiveChecker(client));
    // Event scheduler (1.7.2): 1-hour reminders + "starting now" posts.
    primaryOnly('event checker', () => startEventChecker(client));
    // Slowmode presets (1.7.3): apply day/night slowmode every 15 minutes.
    safeStart('slowmode checker', () => startSlowmodeChecker(client));
    // AFK voice kick + AFK channel auto-create (1.7.4 / 1.8.5): every 5 min.
    safeStart('AFK voice checker', () => startAfkVoiceChecker(client));
    // Custom status roles (1.7.6): 10-minute sweep (presence updates can
    // be missed, so the sweep is the safety net).
    safeStart('status role sweep', () => startStatusRoleSweep(client));
    // Inactive-member re-engagement (1.8.8): daily job per guild.
    safeStart('re-engage checker', () => startReengageChecker(client));
    // Temporary voice channels (2.0.0, M-31): periodic sweep for empty
    // tracked temp channels the leave path missed.
    safeStart('tempvc sweep', () => startTempVcSweep(client));
  },
};
