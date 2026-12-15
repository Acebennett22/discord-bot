// NSFW auto-delete (2.2.16): per-guild nsfw_delete_minutes setting.
// 0 = never delete (default). When > 0, the bot's /kinky reply deletes
// itself after that many minutes. The slash-command invocation itself
// cannot be deleted by the bot — only the bot's reply message.
// Timers are in-memory: a bot restart cancels pending deletions.
const { getGuildSettings } = require('./guildSettings');

const MAX_MINUTES = 10080; // 7 days

async function getNsfwDeleteMinutes(guildId) {
  if (!guildId) return 0;
  const settings = await getGuildSettings(guildId).catch(() => null);
  const minutes = Math.floor(Number(settings?.nsfwDeleteMinutes) || 0);
  return Math.min(MAX_MINUTES, Math.max(0, minutes));
}

// Call after the reply has been sent. No-op when the setting is 0.
async function scheduleNsfwDelete(interaction) {
  const minutes = await getNsfwDeleteMinutes(interaction.guildId);
  if (!minutes) return 0;
  const timer = setTimeout(() => {
    interaction.deleteReply().catch(() => {});
  }, minutes * 60_000);
  timer.unref?.();
  return minutes;
}

module.exports = { getNsfwDeleteMinutes, scheduleNsfwDelete, MAX_MINUTES };
