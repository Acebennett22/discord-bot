// Premium startup: starts the scheduled-messages + reminders loop once
// the client is ready. Separate from ready.js so premium features don't
// touch the core startup path.
const { Events } = require('discord.js');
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

// 2.0.0 (M-05): each starter runs in its own try/catch — one failing
// subsystem must not skip the remaining starters or reject the whole
// ClientReady handler.
function safeStart(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.catch === 'function') {
      result.catch((err) => console.error(`[premiumReady] ${name} failed:`, err?.message || err));
    }
  } catch (err) {
    console.error(`[premiumReady] ${name} failed:`, err?.message || err);
  }
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    // 2.0.0 (L-06): resolve due work the in-memory timers lost on
    // restart (due polls, closed ticket channels, expired trades).
    await runStartupSweep(client).catch(() => {});
    // Changelog announcements (2.0.0): post a short summary of this
    // version's changelog entry in each guild's configured channel,
    // once per version per guild. safeStart: a failure here (or in the
    // poster itself) must not block the remaining starters.
    safeStart('changelog announcements', () => postChangelogsOnStartup(client));
    safeStart('scheduler', () => startScheduler(client));
    // Rotating Discord presence (global stats as the bot's status).
    safeStart('presence', () => startPresence(client));
    // Birthday announcements (hourly check, announce-hour gate inside).
    safeStart('birthday checker', () => startBirthdayChecker(client));
    // Bump reminders (checks every minute, reminds at 2h since last bump).
    safeStart('bump checker', () => startBumpChecker(client));
    // Server analytics: message-count flush + daily snapshots.
    safeStart('analytics', () => startAnalytics(client));
    // Daily trivia (1.10.2): posts each guild's question at its hour.
    safeStart('daily trivia', () => startDailyTrivia(client));
    // Minecraft live status widgets (every 5 min by default).
    safeStart('MC widget checker', () => startMcWidgetChecker(client));
    // Temporary bans: unban expired tempbans (every 5 min + once at startup).
    safeStart('tempban timer', () => startTempbanTimer(client));
    // Weekly economy lottery draw (Sundays 20:00 server-local time).
    safeStart('lottery timer', () => startLotteryTimer(client));
    // 24/7 music mode (1.12.1): rejoin configured voice channels, checked every minute.
    safeStart('24/7 checker', () => start247Checker(client));
    // Countdowns (1.11.3): update live countdown embeds every minute.
    safeStart('countdown checker', () => startCountdownChecker(client));
    // Temporary roles: remove expired roles every minute.
    safeStart('temp role checker', () => startTempRoleChecker(client));
    // Thread auto-archive: archive inactive threads every 15 minutes.
    safeStart('thread archive checker', () => startThreadArchiveChecker(client));
    // Event scheduler (1.7.2): 1-hour reminders + "starting now" posts.
    safeStart('event checker', () => startEventChecker(client));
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
