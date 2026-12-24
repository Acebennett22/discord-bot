// Per-guild settings stored in MySQL (guild_settings table), with an in-memory
// cache. When the DB is down or no row exists, defaults are returned — the bot
// never breaks because a server hasn't run /setup yet.
const db = require('./database');
const config = require('./config');
const { mirrorLogChannel } = require('./logChannels');
const { parseJsonArray, parseJsonObject } = require('./jsonColumns');

// Short TTL cache (60s): dashboard edits are picked up without a restart,
// while the bot still avoids a DB query on every single event.
const cache = new Map(); // guildId -> { settings, at }
const CACHE_TTL_MS = 60_000;
const DEFAULTS = {
  welcomeChannelId: '', welcomeMessage: '', welcomeEnabled: true,
  goodbyeChannelId: '', goodbyeMessage: '', goodbyeEnabled: true,
  suggestionChannelId: '',
  logChannelId: '',
  ticketCategoryId: '', ticketLogChannelId: '', ticketSupportRoleId: '',
  ticketPingRoleIds: [],
  ticketButtonLabel: '',
  serverStatsEnabled: false, serverStatsChannels: {},
  warnThreshold: null, warnAction: null, djRoleId: '', embedColor: '',
  ticketPanelChannelId: '',
  levelUpMessages: true, levelRoles: {},
  liveChannelNameTemplate: '',
  applicationReviewerRoleId: '',
  inviteLogChannelId: '',
  inviteMinAccountAgeDays: null,
  botThreshold: null,
  botAutoAction: 'flag',
  botSuspectRoleId: '',
  verificationEnabled: false,
  verificationChannelId: '',
  verificationRoleId: '',
  verificationMode: 'button',
  verificationPanelMessageId: '',
  tempvcCreateChannelId: '',
  tempvcCategoryId: '',
  birthdayChannelId: '',
  birthdayAnnounceHour: 9,
  bumpChannelId: '',
  defaultWeatherLocation: '',
  weatherUnits: 'imperial',
  aiEnabled: false,
  aiChannelId: '',
  modmailEnabled: false,
  modmailCategoryId: '',
  voiceXpPerMinute: null,
  mediaChannels: [],
  ghostpingEnabled: false,
  ghostpingChannelId: '',
  threadArchiveMinutes: 1440,
  confessionsEnabled: false,
  confessionsChannelId: '',
  confessionsRequireApproval: true,
  birthdayRoleId: '',
  streakBonusPerDay: 25,
  streakMilestoneBonuses: { '7': 'Common Crate', '30': 'Rare Crate', '100': 'Legendary Crate' },
  welcomeImageEnabled: false,
  welcomeImageOnly: false,
  djEnabled: false,
  djOnlySkip: true,
  prestigeRoleId: '',
  music247Enabled: false,
  music247ChannelId: '',
  welcomeDmEnabled: false,
  welcomeDmMessage: '',
  lotteryTicketPrice: 100,
  lotteryChannelId: '',
  antinukeEnabled: false,
  antinukeAction: 'kick',
  antinukeThreshold: 5,
  antinukeLogChannelId: '',
  antinukeWhitelistRoles: [],
  boosterRoleId: '',
  robberyEnabled: true,
  newMemberLinkEnabled: false,
  newMemberLinkDays: 7,
  afkVoiceEnabled: false,
  afkVoiceMinutes: 30,
  afkVoiceChannelId: '',
  afkVoiceExemptRoleId: '',
  imageStarboardChannelId: '',
  imageStarboardThreshold: 3,
  levelupChannelId: '',
  afkAutocreateEnabled: false,
  afkChannelId: '',
  afkMaxUsers: 10,
  autopublishChannels: [],
  reengageEnabled: false,
  reengageDays: 30,
  reengageChannelId: '',
  prefix: '',
  changelogChannelId: '',
  lastChangelogVersion: '',
  // 2.1.8: ephemeral command replies — on by default (less spam), staff
  // can turn it off in General settings.
  ephemeralCommands: true,
  // 2.2.16: /kinky replies auto-delete after this many minutes. 0 = never.
  nsfwDeleteMinutes: 0,
};

const DEFAULT_WELCOME_MESSAGE = 'Welcome to {server}, {user}! You are member #{membercount}.';
const DEFAULT_GOODBYE_MESSAGE = '{username} has left {server}. We had {membercount} members.';

const COLUMNS = [
  'welcome_channel_id', 'welcome_message', 'welcome_enabled',
  'goodbye_channel_id', 'goodbye_message', 'goodbye_enabled',
  'suggestion_channel_id',
  'log_channel_id', 'ticket_category_id', 'ticket_log_channel_id', 'ticket_support_role_id', 'ticket_ping_role_ids',
  'warn_threshold', 'warn_action', 'dj_role_id', 'embed_color', 'ticket_panel_channel_id',
  'level_up_messages', 'level_roles', 'server_stats_enabled', 'server_stats_channels',
  'live_channel_name_template', 'application_reviewer_role_id',
  'invite_log_channel_id', 'invite_min_account_age_days',
  'bot_threshold', 'bot_auto_action', 'bot_suspect_role_id',
  'verification_enabled', 'verification_channel_id', 'verification_role_id',
  'verification_mode', 'verification_panel_message_id',
  'tempvc_create_channel_id', 'tempvc_category_id',
  'birthday_channel_id', 'birthday_announce_hour', 'bump_channel_id',
  'default_weather_location', 'weather_units',
  'welcome_image_enabled', 'welcome_image_only',
  'ai_enabled', 'ai_channel_id',
  'modmail_enabled', 'modmail_category_id',
  'voice_xp_per_minute',
  'media_channels', 'ghostping_enabled', 'ghostping_channel_id',
  'thread_archive_minutes', 'confessions_enabled', 'confessions_channel_id',
  'confessions_require_approval', 'birthday_role_id', 'streak_bonus_per_day',
  'streak_milestone_bonuses',
  'dj_enabled', 'dj_only_skip', 'prestige_role_id',
  'music247_enabled', 'music247_channel_id', 'booster_role_id',
  'robbery_enabled', 'new_member_link_enabled', 'new_member_link_days',
  'welcome_dm_enabled', 'welcome_dm_message',
  'lottery_ticket_price', 'lottery_channel_id',
  'antinuke_enabled', 'antinuke_action', 'antinuke_threshold',
  'antinuke_log_channel_id', 'antinuke_whitelist_roles',
  'afk_voice_enabled', 'afk_voice_minutes', 'afk_voice_channel_id', 'afk_voice_exempt_role_id',
  'image_starboard_channel_id', 'image_starboard_threshold',
  'levelup_channel_id',
  'afk_autocreate_enabled', 'afk_channel_id', 'afk_max_users',
  'autopublish_channels',
  'reengage_enabled', 'reengage_days', 'reengage_channel_id',
  'ticket_button_label',
  'prefix',
  'changelog_channel_id', 'last_changelog_version',
  'ephemeral_commands',
  'nsfw_delete_minutes',
];

async function getGuildSettings(guildId) {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.settings;
  let settings = { ...DEFAULTS };
  if (db.isEnabled()) {
    const rows = await db.query(`SELECT ${COLUMNS.join(', ')} FROM guild_settings WHERE guild_id = ?`, [guildId]);
    if (rows?.length) {
      const r = rows[0];
      // 2.0.0 (H-01): mysql2 returns JSON columns already parsed — a bare
      // JSON.parse() threw and the catch reset these to empty/default, so
      // level-role rewards, stat channels, media threads and streak
      // milestones never fired. The helpers accept both shapes.
      const statChannels = parseJsonObject(r.server_stats_channels, {});
      settings = {
        welcomeChannelId: r.welcome_channel_id || '',
        welcomeMessage: r.welcome_message || DEFAULT_WELCOME_MESSAGE,
        welcomeEnabled: r.welcome_enabled !== 0,
        goodbyeChannelId: r.goodbye_channel_id || '',
        goodbyeMessage: r.goodbye_message || DEFAULT_GOODBYE_MESSAGE,
        goodbyeEnabled: r.goodbye_enabled !== 0,
        suggestionChannelId: r.suggestion_channel_id || '',
        logChannelId: r.log_channel_id || '',
        ticketCategoryId: r.ticket_category_id || '',
        ticketLogChannelId: r.ticket_log_channel_id || '',
        ticketSupportRoleId: r.ticket_support_role_id || '',
        ticketPingRoleIds: (() => { try { const v = r.ticket_ping_role_ids; return Array.isArray(v) ? v : (v ? JSON.parse(v) : []); } catch { return []; } })(),
        serverStatsEnabled: Boolean(r.server_stats_enabled),
        serverStatsChannels: statChannels,
        warnThreshold: r.warn_threshold,
        warnAction: r.warn_action,
        djRoleId: r.dj_role_id || '',
        embedColor: r.embed_color || '',
        ticketPanelChannelId: r.ticket_panel_channel_id || '',
        levelUpMessages: r.level_up_messages !== 0,
        levelRoles: parseJsonObject(r.level_roles, {}),
        liveChannelNameTemplate: r.live_channel_name_template || '',
        applicationReviewerRoleId: r.application_reviewer_role_id || '',
        inviteLogChannelId: r.invite_log_channel_id || '',
        inviteMinAccountAgeDays: r.invite_min_account_age_days,
        botThreshold: r.bot_threshold,
        botAutoAction: r.bot_auto_action || 'flag',
        botSuspectRoleId: r.bot_suspect_role_id || '',
        verificationEnabled: r.verification_enabled === 1,
        verificationChannelId: r.verification_channel_id || '',
        verificationRoleId: r.verification_role_id || '',
        verificationMode: r.verification_mode || 'button',
        verificationPanelMessageId: r.verification_panel_message_id || '',
        tempvcCreateChannelId: r.tempvc_create_channel_id || '',
        tempvcCategoryId: r.tempvc_category_id || '',
        birthdayChannelId: r.birthday_channel_id || '',
        birthdayAnnounceHour: r.birthday_announce_hour ?? 9,
        bumpChannelId: r.bump_channel_id || '',
        defaultWeatherLocation: r.default_weather_location || '',
        weatherUnits: r.weather_units || 'imperial',
        welcomeImageEnabled: r.welcome_image_enabled === 1,
        welcomeImageOnly: r.welcome_image_only === 1,
        aiEnabled: r.ai_enabled === 1,
        aiChannelId: r.ai_channel_id || '',
        modmailEnabled: r.modmail_enabled === 1,
        modmailCategoryId: r.modmail_category_id || '',
        voiceXpPerMinute: r.voice_xp_per_minute ?? null,
        mediaChannels: parseJsonArray(r.media_channels, []),
        ghostpingEnabled: r.ghostping_enabled === 1,
        ghostpingChannelId: r.ghostping_channel_id || '',
        threadArchiveMinutes: r.thread_archive_minutes ?? 1440,
        confessionsEnabled: r.confessions_enabled === 1,
        confessionsChannelId: r.confessions_channel_id || '',
        confessionsRequireApproval: r.confessions_require_approval !== 0,
        birthdayRoleId: r.birthday_role_id || '',
        streakBonusPerDay: r.streak_bonus_per_day ?? 25,
        streakMilestoneBonuses: parseJsonObject(r.streak_milestone_bonuses, { '7': 'Common Crate', '30': 'Rare Crate', '100': 'Legendary Crate' }),
        djEnabled: r.dj_enabled === 1,
        djOnlySkip: r.dj_only_skip !== 0,
        prestigeRoleId: r.prestige_role_id || '',
        music247Enabled: r.music247_enabled === 1,
        music247ChannelId: r.music247_channel_id || '',
        boosterRoleId: r.booster_role_id || '',
        robberyEnabled: r.robbery_enabled !== 0,
        newMemberLinkEnabled: r.new_member_link_enabled === 1,
        newMemberLinkDays: r.new_member_link_days ?? 7,
        welcomeDmEnabled: r.welcome_dm_enabled === 1,
        welcomeDmMessage: r.welcome_dm_message || '',
        lotteryTicketPrice: r.lottery_ticket_price ?? 100,
        lotteryChannelId: r.lottery_channel_id || '',
        antinukeEnabled: r.antinuke_enabled === 1,
        antinukeAction: r.antinuke_action || 'kick',
        antinukeThreshold: r.antinuke_threshold ?? 5,
        antinukeLogChannelId: r.antinuke_log_channel_id || '',
        antinukeWhitelistRoles: (() => { try { const v = r.antinuke_whitelist_roles; return Array.isArray(v) ? v : (v ? JSON.parse(v) : []); } catch { return []; } })(),
        afkVoiceEnabled: r.afk_voice_enabled === 1,
        afkVoiceMinutes: r.afk_voice_minutes ?? 30,
        afkVoiceChannelId: r.afk_voice_channel_id || '',
        afkVoiceExemptRoleId: r.afk_voice_exempt_role_id || '',
        imageStarboardChannelId: r.image_starboard_channel_id || '',
        imageStarboardThreshold: r.image_starboard_threshold ?? 3,
        levelupChannelId: r.levelup_channel_id || '',
        afkAutocreateEnabled: r.afk_autocreate_enabled === 1,
        afkChannelId: r.afk_channel_id || '',
        afkMaxUsers: r.afk_max_users ?? 10,
        autopublishChannels: (() => { try { const v = r.autopublish_channels; return Array.isArray(v) ? v : (v ? JSON.parse(v) : []); } catch { return []; } })(),
        reengageEnabled: r.reengage_enabled === 1,
        reengageDays: r.reengage_days ?? 30,
        reengageChannelId: r.reengage_channel_id || '',
        ticketButtonLabel: r.ticket_button_label || '',
        prefix: r.prefix || '',
        changelogChannelId: r.changelog_channel_id || '',
        lastChangelogVersion: r.last_changelog_version || '',
        // 2.1.8: !== 0 so a NULL column on an existing row (pre-migration)
        // reads as the default true, same as the other default-on flags.
        ephemeralCommands: r.ephemeral_commands !== 0,
        nsfwDeleteMinutes: Math.max(0, Math.floor(Number(r.nsfw_delete_minutes) || 0)),
      };
    }
  }
  // Legacy fallback: a single welcome channel from config.json.
  if (!settings.welcomeChannelId && config.welcomeChannelId) settings.welcomeChannelId = config.welcomeChannelId;
  cache.set(guildId, { settings, at: Date.now() });
  return settings;
}

async function setGuildSettings(guildId, patch) {
  // 2.2.34: warn on (and drop) keys DEFAULTS doesn't know. Only known
  // keys are persisted below, so an unknown key — e.g. the old
  // mis-cased anti-nuke keys — used to live in the 60s cache, look
  // saved, then silently vanish. No caller passes legit dynamic keys
  // (serverBackup already filters restores to DEFAULTS), so dropping
  // them cannot break an existing caller; the warning names the bug.
  const cleanPatch = {};
  for (const [key, value] of Object.entries(patch || {})) {
    if (key in DEFAULTS) cleanPatch[key] = value;
    else console.warn(`[guildSettings] setGuildSettings: unknown key "${key}" for guild ${guildId} — not in DEFAULTS, ignored (it would not persist).`);
  }
  const current = await getGuildSettings(guildId);
  const next = { ...current, ...cleanPatch };
  cache.set(guildId, { settings: next, at: Date.now() });
  if (!db.isEnabled()) return { saved: false, settings: next };
  const values = [
    next.welcomeChannelId || null, next.welcomeMessage || null, next.welcomeEnabled ? 1 : 0,
    next.goodbyeChannelId || null, next.goodbyeMessage || null, next.goodbyeEnabled ? 1 : 0,
    next.suggestionChannelId || null,
    next.logChannelId || null, next.ticketCategoryId || null, next.ticketLogChannelId || null,
    next.ticketSupportRoleId || null, JSON.stringify(next.ticketPingRoleIds || []),
    next.warnThreshold ?? null, next.warnAction || null, next.djRoleId || null,
    next.embedColor || null, next.ticketPanelChannelId || null,
    next.levelUpMessages ? 1 : 0, JSON.stringify(next.levelRoles || {}),
    next.serverStatsEnabled ? 1 : 0, JSON.stringify(next.serverStatsChannels || {}),
    next.liveChannelNameTemplate || null,
    next.applicationReviewerRoleId || null,
    next.inviteLogChannelId || null,
    next.inviteMinAccountAgeDays ?? null,
    next.botThreshold ?? null,
    next.botAutoAction || 'flag',
    next.botSuspectRoleId || null,
    next.verificationEnabled ? 1 : 0,
    next.verificationChannelId || null,
    next.verificationRoleId || null,
    next.verificationMode || 'button',
    next.verificationPanelMessageId || null,
    next.tempvcCreateChannelId || null,
    next.tempvcCategoryId || null,
    next.birthdayChannelId || null,
    next.birthdayAnnounceHour ?? 9,
    next.bumpChannelId || null,
    next.defaultWeatherLocation || null,
    next.weatherUnits || 'imperial',
    next.welcomeImageEnabled ? 1 : 0,
    next.welcomeImageOnly ? 1 : 0,
    next.aiEnabled ? 1 : 0,
    next.aiChannelId || null,
    next.modmailEnabled ? 1 : 0,
    next.modmailCategoryId || null,
    next.voiceXpPerMinute ?? null,
    JSON.stringify(next.mediaChannels || []),
    next.ghostpingEnabled ? 1 : 0,
    next.ghostpingChannelId || null,
    next.threadArchiveMinutes ?? 1440,
    next.confessionsEnabled ? 1 : 0,
    next.confessionsChannelId || null,
    next.confessionsRequireApproval ? 1 : 0,
    next.birthdayRoleId || null,
    next.streakBonusPerDay ?? 25,
    JSON.stringify(next.streakMilestoneBonuses || { '7': 'Common Crate', '30': 'Rare Crate', '100': 'Legendary Crate' }),
    next.djEnabled ? 1 : 0,
    next.djOnlySkip ? 1 : 0,
    next.prestigeRoleId || null,
    next.music247Enabled ? 1 : 0,
    next.music247ChannelId || null,
    next.boosterRoleId || null,
    next.robberyEnabled ? 1 : 0,
    next.newMemberLinkEnabled ? 1 : 0,
    next.newMemberLinkDays ?? 7,
    next.welcomeDmEnabled ? 1 : 0,
    next.welcomeDmMessage || null,
    next.lotteryTicketPrice ?? 100,
    next.lotteryChannelId || null,
    next.antinukeEnabled ? 1 : 0,
    next.antinukeAction || 'kick',
    next.antinukeThreshold ?? 5,
    next.antinukeLogChannelId || null,
    JSON.stringify(next.antinukeWhitelistRoles || []),
    next.afkVoiceEnabled ? 1 : 0,
    next.afkVoiceMinutes ?? 30,
    next.afkVoiceChannelId || null,
    next.afkVoiceExemptRoleId || null,
    next.imageStarboardChannelId || null,
    next.imageStarboardThreshold ?? 3,
    next.levelupChannelId || null,
    next.afkAutocreateEnabled ? 1 : 0,
    next.afkChannelId || null,
    next.afkMaxUsers ?? 10,
    JSON.stringify(next.autopublishChannels || []),
    next.reengageEnabled ? 1 : 0,
    next.reengageDays ?? 30,
    next.reengageChannelId || null,
    next.ticketButtonLabel || null,
    next.prefix || null,
    next.changelogChannelId || null,
    next.lastChangelogVersion || null,
    next.ephemeralCommands ? 1 : 0,
    Math.min(10080, Math.max(0, Math.floor(Number(next.nsfwDeleteMinutes) || 0))),
  ];
  // COLUMNS.length columns, values.length params — keep them in sync.
  if (values.length !== COLUMNS.length) throw new Error(`guildSettings column/param mismatch: ${COLUMNS.length} columns, ${values.length} values`);
  // M-14: db.query() swallows errors and returns null, so a failed write
  // used to be reported as saved: true. Use queryDetailed and report the
  // failure — and drop the optimistic cache entry, so the failed write
  // does not linger in memory as if it had landed.
  const { error } = await db.queryDetailed(
    `INSERT INTO guild_settings (guild_id, ${COLUMNS.join(', ')})
     VALUES (?, ${COLUMNS.map(() => '?').join(', ')})
     ON DUPLICATE KEY UPDATE ${COLUMNS.map((c) => `${c} = VALUES(${c})`).join(', ')}`,
    [guildId, ...values],
  );
  if (error) {
    cache.delete(guildId);
    console.warn('[guildSettings] setGuildSettings write failed:', error.message);
    return { saved: false, settings: next };
  }
  // 1.16.20: keep the new log_channels table in sync — only for the log
  // channels that actually changed, so a save that only touches an
  // unrelated setting (welcome, levels, …) never touches them.
  // 2.0.0 (M-20) semantics, decided: the General tab's log channel IS the
  // master log channel's legacy source (matching the seed in
  // logChannels.js, which seeds BOTH master and moderation from it, and
  // the comment above that always said so). Changing it therefore moves
  // the master channel (and moderation, which was already mirrored) —
  // every log type that has no per-type override follows it. A master
  // chosen explicitly on the Log Channels page is overwritten by a later
  // General-tab change; use the Log Channels page for per-type control.
  await mirrorLogChannel(guildId, 'master', current.logChannelId, next.logChannelId);
  await mirrorLogChannel(guildId, 'moderation', current.logChannelId, next.logChannelId);
  await mirrorLogChannel(guildId, 'ticket', current.ticketLogChannelId, next.ticketLogChannelId);
  await mirrorLogChannel(guildId, 'invite', current.inviteLogChannelId, next.inviteLogChannelId);
  await mirrorLogChannel(guildId, 'antinuke', current.antinukeLogChannelId, next.antinukeLogChannelId);
  return { saved: true, settings: next };
}

function invalidate(guildId) { cache.delete(guildId); }

module.exports = { getGuildSettings, setGuildSettings, invalidate, DEFAULTS, DEFAULT_WELCOME_MESSAGE, DEFAULT_GOODBYE_MESSAGE };
