// MySQL logging + stats (mysql2/promise connection pool).
// GRACEFUL FALLBACK: if the database section in config.json is still a
// placeholder, or MySQL is unreachable, the bot keeps running — every
// helper below becomes a no-op and logs a warning once. Commands still work.
const mysql = require('mysql2/promise');
const config = require('./config');

let pool = null;
let enabled = false;
// DB failure telemetry (M-02): query() used to warn exactly once, then fail
// silently forever. Count every failure and re-warn at most once an hour
// so a degraded database stays visible without spamming the log.
let queryErrors = 0;
let lastWarnAt = 0;
let lastErrorMessage = null;
let lastErrorAt = null;
const WARN_THROTTLE_MS = 60 * 60 * 1000;

function dbConfigured() {
  const db = config.database || {};
  return db.host && db.user && db.database
    && db.password && db.password !== 'YOUR_MYSQL_PASSWORD_HERE';
}

async function initDatabase() {
  if (!dbConfigured()) {
    console.warn('[db] Database not configured in config.json — running without MySQL logging/stats.');
    return false;
  }
  const db = config.database;
  try {
    pool = mysql.createPool({
      host: db.host,
      port: db.port || 3306,
      user: db.user,
      password: db.password,
      database: db.database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });
    const conn = await pool.getConnection();
    await conn.ping();
    conn.release();
    enabled = true;
    console.log('[db] Connected to MySQL.');
    // Self-heal schema drift: CREATE TABLE IF NOT EXISTS never adds columns
    // to tables that already exist, and older ALTER notes in sql/schema.sql
    // were only comments — so an existing DB can be missing columns the code
    // already queries (e.g. user_levels.messages). Add any that are absent.
    // A failure here only warns; the bot keeps running without the column.
    await runMigrations(db.database).catch((err) => console.warn('[db] Migration check failed (continuing):', err.message));
    return true;
  } catch (err) {
    console.warn('[db] Could not connect to MySQL — continuing without database logging:', err.message);
    pool = null;
    enabled = false;
    return false;
  }
}

// Columns that were added by ALTER notes but never made it into the CREATE
// TABLE statements — fresh installs get them from the CREATE now, existing
// installs get them here. [table, column, definition]
const MISSING_COLUMNS = [
  ['user_levels', 'messages', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  ['user_levels', 'prestige', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  ['tickets', 'panel_id', 'BIGINT UNSIGNED NULL'],
  ['giveaways', 'bonus_role_id', 'VARCHAR(32) NULL'],
  ['giveaways', 'bonus_entries', 'INT NULL'],
  ['polls', 'final_counts', 'JSON NULL'],
  ['polls', 'buttons', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'ticket_button_label', 'VARCHAR(80) NULL'],
  ['guild_settings', 'ticket_ping_role_ids', 'JSON NULL'],
  ['ticket_panels', 'ping_role_ids', 'JSON NULL'],
  ['guild_settings', 'prefix', 'VARCHAR(32) NULL'],
  // 2.1.6: per-hub temp VC name template.
  ['tempvc_hubs', 'name_template', 'VARCHAR(100) NULL'],
  // 2.0.0: changelog announcements — channel the admin picks on the
  // Log Channels tab, and the last version posted there.
  ['guild_settings', 'changelog_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'last_changelog_version', 'VARCHAR(16) NULL'],
  // 2.1.8: ephemeral command replies toggle (General settings). NULL on
  // existing rows reads as the default true (see guildSettings.js).
  ['guild_settings', 'ephemeral_commands', 'TINYINT(1) NULL'],
  // 2.2.16: NSFW auto-delete minutes (0 = never, the default).
  ['guild_settings', 'nsfw_delete_minutes', 'INT NOT NULL DEFAULT 0'],
  // 3.1.0 analytics: daily command count next to messages_count.
  // Derived from command_logs by backfill (analytics.js), never
  // counter-incremented, so it cannot double-count the log.
  ['guild_daily_stats', 'commands_count', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  // 2.2.27: exclusive reaction roles (picking one removes the others on
  // the same message — e.g. a color picker). Default 0 = old toggle.
  ['reaction_roles', 'exclusive', 'TINYINT(1) NOT NULL DEFAULT 0'],
  // 2.0.0 (H-02): scheduler retry/dead-letter + atomic claim columns.
  ['scheduled_messages', 'attempts', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  ['scheduled_messages', 'last_error', 'VARCHAR(500) NULL'],
  ['scheduled_messages', 'dead', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['scheduled_messages', 'claimed_at', 'TIMESTAMP NULL'],
  // 3.1.0: dashboard scheduled announcements — daily/weekly recurrence
  // in an IANA timezone, pause, and last successful send. send_at holds
  // the next run (UTC); existing rows read as one-offs, as before.
  ['scheduled_messages', 'recurrence', "ENUM('once','daily','weekly') NOT NULL DEFAULT 'once'"],
  ['scheduled_messages', 'timezone', "VARCHAR(64) NOT NULL DEFAULT 'UTC'"],
  ['scheduled_messages', 'paused', 'TINYINT(1) NOT NULL DEFAULT 0'],
  // Stored wall-clock time/weekday so a spring-forward gap day (02:30
  // shifting to 03:30) does not drift the schedule permanently.
  ['scheduled_messages', 'local_time', 'VARCHAR(5) NULL'],
  ['scheduled_messages', 'local_weekday', 'TINYINT NULL'],
  ['scheduled_messages', 'last_sent_at', 'TIMESTAMP NULL'],
  ['scheduled_messages', 'updated_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
  ['reminders', 'attempts', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  ['reminders', 'last_error', 'VARCHAR(500) NULL'],
  ['reminders', 'dead', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['reminders', 'claimed_at', 'TIMESTAMP NULL'],
  // 3.1.0 cleanup: every remaining column that only existed as a
  // commented-out ALTER note in sql/schema.sql / sql/premium.sql (plus
  // the three live-channel columns the README told operators to ALTER
  // by hand). Fresh installs already get all of these from the CREATE
  // TABLE statements — definitions below are copied from those CREATEs —
  // but an existing install that never ran the manual ALTERs was
  // missing them, and the guides' ALTER instructions errored as
  // duplicates on installs that had. runMigrations checks
  // INFORMATION_SCHEMA first, so each is added only when absent.
  ['automod_settings', 'antispam_action', 'ENUM(\'delete\',\'warn\',\'timeout\',\'delete_warn\',\'delete_timeout\') NOT NULL DEFAULT \'delete_warn\''],
  ['automod_settings', 'caps_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['automod_settings', 'caps_min_length', 'INT UNSIGNED NOT NULL DEFAULT 10'],
  ['automod_settings', 'caps_percent', 'INT UNSIGNED NOT NULL DEFAULT 70'],
  ['automod_settings', 'dup_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['automod_settings', 'dup_max', 'INT UNSIGNED NOT NULL DEFAULT 3'],
  ['automod_settings', 'link_max', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  ['automod_settings', 'mention_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['automod_settings', 'mention_max', 'INT UNSIGNED NOT NULL DEFAULT 5'],
  ['economy_users', 'best_streak', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  ['economy_users', 'daily_streak', 'INT UNSIGNED NOT NULL DEFAULT 0'],
  ['economy_users', 'last_daily_date', 'DATE NULL'],
  ['giveaways', 'min_days_in_server', 'INT NULL'],
  ['giveaways', 'min_level', 'INT NULL'],
  ['guild_settings', 'afk_autocreate_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'afk_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'afk_max_users', 'INT NOT NULL DEFAULT 10'],
  ['guild_settings', 'afk_voice_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'afk_voice_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'afk_voice_exempt_role_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'afk_voice_minutes', 'INT NOT NULL DEFAULT 30'],
  ['guild_settings', 'ai_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'ai_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'antinuke_action', 'VARCHAR(16) NOT NULL DEFAULT \'kick\''],
  ['guild_settings', 'antinuke_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'antinuke_log_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'antinuke_threshold', 'INT NOT NULL DEFAULT 5'],
  ['guild_settings', 'antinuke_whitelist_roles', 'JSON NULL'],
  ['guild_settings', 'autopublish_channels', 'JSON NULL'],
  ['guild_settings', 'birthday_announce_hour', 'INT NOT NULL DEFAULT 9'],
  ['guild_settings', 'birthday_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'booster_role_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'bot_auto_action', 'ENUM(\'flag\',\'kick\',\'ban\') NOT NULL DEFAULT \'flag\''],
  ['guild_settings', 'bot_suspect_role_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'bot_threshold', 'INT NULL'],
  ['guild_settings', 'bump_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'default_weather_location', 'VARCHAR(128) NULL'],
  ['guild_settings', 'dj_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'dj_only_skip', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['guild_settings', 'ghostping_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'ghostping_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'goodbye_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'goodbye_enabled', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['guild_settings', 'goodbye_message', 'TEXT NULL'],
  ['guild_settings', 'image_starboard_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'image_starboard_threshold', 'INT NOT NULL DEFAULT 3'],
  ['guild_settings', 'levelup_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'live_channel_name_template', 'VARCHAR(100) NULL'],
  ['guild_settings', 'lottery_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'lottery_ticket_price', 'INT NOT NULL DEFAULT 100'],
  ['guild_settings', 'media_channels', 'JSON NULL'],
  ['guild_settings', 'modmail_category_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'modmail_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'music247_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'music247_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'new_member_link_days', 'INT NOT NULL DEFAULT 7'],
  ['guild_settings', 'new_member_link_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'prestige_role_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'reengage_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'reengage_days', 'INT NOT NULL DEFAULT 30'],
  ['guild_settings', 'reengage_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'robbery_enabled', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['guild_settings', 'suggestion_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'tempvc_category_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'tempvc_create_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'verification_channel_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'verification_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'verification_mode', 'ENUM(\'button\',\'captcha\') NOT NULL DEFAULT \'button\''],
  ['guild_settings', 'verification_panel_message_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'verification_role_id', 'VARCHAR(32) NULL'],
  ['guild_settings', 'weather_units', 'ENUM(\'imperial\',\'metric\') NOT NULL DEFAULT \'imperial\''],
  ['guild_settings', 'welcome_dm_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'welcome_dm_message', 'TEXT NULL'],
  ['guild_settings', 'welcome_enabled', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['guild_settings', 'welcome_image_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'welcome_image_only', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ['guild_settings', 'welcome_message', 'TEXT NULL'],
  ['reaction_roles', 'enabled', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['reaction_roles', 'min_days_in_server', 'INT NULL'],
  ['reaction_roles', 'min_level', 'INT NULL'],
  ['reaction_roles', 'required_role_id', 'VARCHAR(32) NULL'],
  ['shop_items', 'crate_contents', 'JSON NULL'],
  ['shop_items', 'emoji', 'VARCHAR(16) NULL'],
  ['shop_items', 'sell_price', 'INT UNSIGNED NULL'],
  ['shop_items', 'type', 'ENUM(\'role\',\'crate\',\'consumable\',\'collectible\') NOT NULL DEFAULT \'collectible\''],
  ['streamers', 'include_clip', 'TINYINT(1) NOT NULL DEFAULT 1'],
  ['streamers', 'live_channel_id', 'VARCHAR(32) NULL'],
  ['streamers', 'live_channel_original_name', 'VARCHAR(100) NULL'],
];

// Indexes added after the CREATE TABLE shipped — same self-heal as columns.
// [table, index name, ADD definition]
const MISSING_INDEXES = [
  // 2.0.0 (L-34): one pending level reminder per (guild, user, level) —
  // stops double-clicks creating duplicate rows and duplicate DMs.
  ['level_reminders', 'uq_level_reminder', 'UNIQUE KEY `uq_level_reminder` (guild_id, user_id, target_level)'],
];

// The autoresponders table failed to create on installs whose wizard ran
// before the `trigger` reserved-word fix (1.14.12) — recreate if absent.
const AUTORESPONDERS_CREATE = `CREATE TABLE IF NOT EXISTS autoresponders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(32) NOT NULL,
  \`trigger\` VARCHAR(128) NOT NULL,
  response VARCHAR(2000) NOT NULL,
  match_type ENUM('contains','exact') NOT NULL DEFAULT 'contains',
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  use_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_by VARCHAR(32) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_autoresponder (guild_id, \`trigger\`),
  INDEX idx_autoresponders_guild (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// The embeds table (2.2.28 self-heal) — tracked sent embeds (/embed create
// + dashboard Embed Creator) for the dashboard Embeds editor. Same shape as
// sql/schema.sql; existing installs get it here on startup.
const EMBEDS_CREATE = `CREATE TABLE IF NOT EXISTS embeds (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(32) NOT NULL,
  message_id VARCHAR(32) NULL,
  channel_id VARCHAR(32) NOT NULL,
  embed_json JSON NOT NULL,
  created_by VARCHAR(32) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_embeds_guild (guild_id, channel_id),
  INDEX idx_embeds_message (guild_id, message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Blacklists (2.2.29 self-heal) — global server/user blacklists managed
// from the dashboard Staff → Blacklist page and /owner blacklist-*.
// Same shape as sql/schema.sql; existing installs get them on startup.
const BLACKLIST_TABLES = [
  `CREATE TABLE IF NOT EXISTS guild_blacklist (
    guild_id VARCHAR(32) NOT NULL,
    reason VARCHAR(500) NULL,
    added_by VARCHAR(32) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (guild_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS user_blacklist (
    user_id VARCHAR(32) NOT NULL,
    reason VARCHAR(500) NULL,
    added_by VARCHAR(32) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

// The sticky_messages table (1.15.15) — same self-heal as autoresponders:
// CREATE TABLE IF NOT EXISTS in sql/schema.sql only runs on fresh installs
// (the wizard), so existing installs get the table here on startup.
const STICKY_MESSAGES_CREATE = `CREATE TABLE IF NOT EXISTS sticky_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  message_id VARCHAR(32) NULL,
  content VARCHAR(2000) NOT NULL,
  created_by VARCHAR(32) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sticky_channel (guild_id, channel_id),
  INDEX idx_sticky_guild (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// The dashboard_accounts table (1.16.6) — same self-heal as sticky_messages:
// CREATE TABLE IF NOT EXISTS in sql/schema.sql only runs on fresh installs
// (the wizard), so existing installs get the table here on startup.
const DASHBOARD_ACCOUNTS_CREATE = `CREATE TABLE IF NOT EXISTS dashboard_accounts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(32) NOT NULL,
  password_hash VARCHAR(256) NOT NULL,
  role ENUM('admin','staff','viewer') NOT NULL DEFAULT 'viewer',
  disabled TINYINT(1) NOT NULL DEFAULT 0,
  created_by VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dashboard_account_username (username),
  INDEX idx_dashboard_accounts_role (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// The guild_bot_identity table (1.16.8) — same self-heal as sticky_messages:
// CREATE TABLE IF NOT EXISTS in sql/schema.sql only runs on fresh installs
// (the wizard), so existing installs get the table here on startup.
const GUILD_BOT_IDENTITY_CREATE = `CREATE TABLE IF NOT EXISTS guild_bot_identity (
  guild_id VARCHAR(32) NOT NULL,
  nickname VARCHAR(32) NULL,
  avatar_path VARCHAR(255) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// The tempvc_hubs table (1.16.17) — same self-heal as guild_bot_identity:
// one row per "join to create" hub channel, with the category its temp
// channels are created under. created_by_bot marks channels the bot made
// (via /tempvc setup add or the dashboard) so removal can delete them too.
const TEMPVC_HUBS_CREATE = `CREATE TABLE IF NOT EXISTS tempvc_hubs (
  guild_id VARCHAR(32) NOT NULL,
  create_channel_id VARCHAR(32) NOT NULL,
  category_id VARCHAR(32) NULL,
  created_by_bot TINYINT(1) NOT NULL DEFAULT 1,
  name_template VARCHAR(100) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (guild_id, create_channel_id),
  INDEX idx_tempvc_hubs_guild (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// The log_channels table (1.16.20) — one row per guild, the single routing
// source for every log type (see src/utils/logChannels.js). Per-type columns
// hold a channel id, NULL (unset — fall back to the master channel), or ''
// (explicitly off); the master column holds a channel id or NULL. The table
// is lazily seeded from the legacy per-table log channel settings on first
// read, so existing servers keep logging exactly where they did.
const LOG_CHANNELS_CREATE = `CREATE TABLE IF NOT EXISTS log_channels (
  guild_id VARCHAR(32) NOT NULL,
  master_channel_id VARCHAR(32) NULL,
  member_channel_id VARCHAR(32) NULL,
  message_channel_id VARCHAR(32) NULL,
  moderation_channel_id VARCHAR(32) NULL,
  ticket_channel_id VARCHAR(32) NULL,
  invite_channel_id VARCHAR(32) NULL,
  antinuke_channel_id VARCHAR(32) NULL,
  automod_channel_id VARCHAR(32) NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// The giveaway_winners table (2.0.0, M-37) — same self-heal as
// log_channels: records who won each giveaway so rerolls exclude them.
const GIVEAWAY_WINNERS_CREATE = `CREATE TABLE IF NOT EXISTS giveaway_winners (
  giveaway_id BIGINT UNSIGNED NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  won_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (giveaway_id, user_id),
  INDEX idx_giveaway_winners_giveaway (giveaway_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Per-channel daily activity counters (3.1.0 analytics) — same
// self-heal as the tables above. messages_count is batch-flushed by
// analytics.recordMessage; commands_count is backfilled from
// command_logs (absolute values, idempotent). Fresh installs get the
// table from sql/schema.sql.
const GUILD_DAILY_CHANNEL_STATS_CREATE = `CREATE TABLE IF NOT EXISTS guild_daily_channel_stats (
  guild_id VARCHAR(32) NOT NULL,
  date DATE NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  messages_count INT UNSIGNED NOT NULL DEFAULT 0,
  commands_count INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, date, channel_id),
  INDEX idx_gdcs_guild_date (guild_id, date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Bug reports from the public dashboard support page (/support, 2.1.0):
// any dashboard user can report a bug; staff triage them on /staff/support.
// reporter_id/name are captured from the Discord session when logged in,
// or from the optional name field for logged-out reporters (both NULL then).
// Webhook + staff-DM notifications are best-effort and never block the save.
const SUPPORT_REPORTS_CREATE = `CREATE TABLE IF NOT EXISTS support_reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reporter_id VARCHAR(32) NULL,
  reporter_name VARCHAR(128) NULL,
  reporter_contact VARCHAR(128) NULL,
  page VARCHAR(255) NULL,
  title VARCHAR(200) NOT NULL,
  body VARCHAR(4000) NOT NULL,
  steps VARCHAR(4000) NULL,
  status ENUM('open','in_progress','resolved') NOT NULL DEFAULT 'open',
  resolved_by VARCHAR(32) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_support_reports_status (status),
  INDEX idx_support_reports_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Feature suggestions for the bot itself (2.2.31) — distinct from the
// per-server suggestions table. Submitted from the dashboard /suggest
// page (logged-in only; Discord id, or local:<id> for local accounts —
// same actor shape as staff_audit) or /suggest feature in a server.
// guild_id/guild_name record where it was submitted from (if anywhere);
// the voting embed fans out to every configured server (3.1.0) and each
// copy is tracked in feature_suggestion_posts. Staff triage on
// /staff/suggestions; votes live in feature_suggestion_votes (one per
// user, toggle/change) with counts cached on the suggestion row.
const FEATURE_SUGGESTION_TABLES = [
  `CREATE TABLE IF NOT EXISTS feature_suggestions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    submitter_id VARCHAR(32) NOT NULL,
    submitter_name VARCHAR(128) NOT NULL,
    category ENUM('command','dashboard','music','moderation','fun','other') NOT NULL DEFAULT 'other',
    title VARCHAR(120) NOT NULL,
    description VARCHAR(2000) NOT NULL,
    status ENUM('new','reviewed','planned','added','declined') NOT NULL DEFAULT 'new',
    guild_id VARCHAR(32) NULL,
    guild_name VARCHAR(128) NULL,
    channel_id VARCHAR(32) NULL,
    message_id VARCHAR(32) NULL,
    votes_up INT UNSIGNED NOT NULL DEFAULT 0,
    votes_down INT UNSIGNED NOT NULL DEFAULT 0,
    reviewed_by VARCHAR(32) NULL,
    reviewed_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_feature_suggestions_status (status),
    INDEX idx_feature_suggestions_created (created_at),
    INDEX idx_feature_suggestions_submitter (submitter_id),
    INDEX idx_feature_suggestions_guild (guild_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS feature_suggestion_votes (
    suggestion_id BIGINT UNSIGNED NOT NULL,
    user_id VARCHAR(32) NOT NULL,
    vote ENUM('up','down') NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (suggestion_id, user_id),
    INDEX idx_feature_suggestion_votes_user (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  // 3.1.0 fan-out: one row per posted voting embed (every guild with a
  // suggestions channel configured), so votes/status sync all copies.
  `CREATE TABLE IF NOT EXISTS feature_suggestion_posts (
    suggestion_id BIGINT UNSIGNED NOT NULL,
    guild_id VARCHAR(32) NOT NULL,
    channel_id VARCHAR(32) NOT NULL,
    message_id VARCHAR(32) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (suggestion_id, guild_id),
    INDEX idx_feature_suggestion_posts_guild (guild_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

// D&D character sheets (2.2.0) — one per member per server. Ability scores
// 3-30 (default 10); proficient_skills is a comma-separated list of skill
// names from src/utils/dnd.js SKILLS. hp_current starts at hp_max.
const DND_CHARACTERS_CREATE = `CREATE TABLE IF NOT EXISTS dnd_characters (
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  name VARCHAR(100) NOT NULL,
  class VARCHAR(50) NOT NULL,
  level TINYINT UNSIGNED NOT NULL DEFAULT 1,
  race VARCHAR(50) NULL,
  hp_current INT NOT NULL,
  hp_max INT NOT NULL,
  ac INT NOT NULL,
  \`str\` TINYINT NOT NULL DEFAULT 10,
  \`dex\` TINYINT NOT NULL DEFAULT 10,
  \`con\` TINYINT NOT NULL DEFAULT 10,
  \`int\` TINYINT NOT NULL DEFAULT 10,
  \`wis\` TINYINT NOT NULL DEFAULT 10,
  \`cha\` TINYINT NOT NULL DEFAULT 10,
  proficient_skills VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (guild_id, user_id),
  INDEX idx_dnd_characters_guild (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// D&D initiative order (2.2.0) — one combat tracker per channel. name is
// the character name (or display name) snapshotted when the entry is added,
// so the order still reads if the member's sheet changes mid-fight.
const DND_INITIATIVE_CREATE = `CREATE TABLE IF NOT EXISTS dnd_initiative (
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  name VARCHAR(100) NOT NULL,
  initiative INT NOT NULL,
  modifier INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (guild_id, channel_id, user_id),
  INDEX idx_dnd_initiative_channel (guild_id, channel_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// PixxieBot-inspired games (2.2.7) + love/profile (2.2.8) tables.
const PIXXIE_TABLES = [
  `CREATE TABLE IF NOT EXISTS hangry_stats (
    guild_id VARCHAR(32) NOT NULL, user_id VARCHAR(32) NOT NULL,
    wins INT UNSIGNED NOT NULL DEFAULT 0, games INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id), INDEX idx_hangry_guild (guild_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS guess_games (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    guild_id VARCHAR(32) NOT NULL, channel_id VARCHAR(32) NOT NULL,
    secret INT NOT NULL, min_value INT NOT NULL DEFAULT 1, max_value INT NOT NULL DEFAULT 100,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id), INDEX idx_guess_channel (guild_id, channel_id, active)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS guess_stats (
    guild_id VARCHAR(32) NOT NULL, user_id VARCHAR(32) NOT NULL,
    wins INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id), INDEX idx_guess_stats_guild (guild_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sentence_games (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    guild_id VARCHAR(32) NOT NULL, channel_id VARCHAR(32) NOT NULL,
    output_channel_id VARCHAR(32) NULL, words JSON NULL, last_user_id VARCHAR(32) NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id), INDEX idx_sentence_channel (guild_id, channel_id, active)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS marriages (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    guild_id VARCHAR(32) NOT NULL, user_id VARCHAR(32) NOT NULL, partner_id VARCHAR(32) NOT NULL,
    status ENUM('pending','married') NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id), INDEX idx_marriages_guild (guild_id), INDEX idx_marriages_user (guild_id, user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS kinky_optouts (
    guild_id VARCHAR(32) NOT NULL, user_id VARCHAR(32) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (guild_id, user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS reputation (
    guild_id VARCHAR(32) NOT NULL, user_id VARCHAR(32) NOT NULL,
    points INT NOT NULL DEFAULT 0, last_given_at TIMESTAMP NULL,
    PRIMARY KEY (guild_id, user_id), INDEX idx_rep_guild (guild_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

// The warns table — same self-heal as the tables above: installs whose
// schema predates it silently lost every mirrored warn (the JSON store
// in utils/warns.js stayed primary, so nothing looked broken).
const WARNS_CREATE = `CREATE TABLE IF NOT EXISTS warns (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(32) NOT NULL,
  user_id VARCHAR(32) NOT NULL,
  moderator_id VARCHAR(32) NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_warns_guild_user (guild_id, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Scheduled messages (3.1.0 self-heal) — the table originally shipped
// only in sql/premium.sql, so an install that ran just schema.sql never
// got it and /tools schedule + the scheduler loop silently no-oped.
// Same shape as sql/schema.sql / sql/premium.sql, recurrence columns
// included; existing tables get those columns from MISSING_COLUMNS.
const SCHEDULED_MESSAGES_CREATE = `CREATE TABLE IF NOT EXISTS scheduled_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  guild_id VARCHAR(32) NOT NULL,
  channel_id VARCHAR(32) NOT NULL,
  author_id VARCHAR(32) NOT NULL,
  content TEXT NULL,
  embed_json JSON NULL,
  send_at TIMESTAMP NOT NULL,
  sent TINYINT(1) NOT NULL DEFAULT 0,
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(500) NULL,
  dead TINYINT(1) NOT NULL DEFAULT 0,
  claimed_at TIMESTAMP NULL,
  recurrence ENUM('once','daily','weekly') NOT NULL DEFAULT 'once',
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC',
  paused TINYINT(1) NOT NULL DEFAULT 0,
  local_time VARCHAR(5) NULL,
  local_weekday TINYINT NULL,
  last_sent_at TIMESTAMP NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_scheduled_due (sent, send_at),
  INDEX idx_scheduled_guild (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Per-guild auto setup wizard progress (3.1.1) — same self-heal as the
// tables above, so existing installs get it on startup with no manual
// SQL. Shape matches sql/schema.sql; feature settings stay in their
// existing tables, this row is only wizard progress.
const GUILD_SETUP_WIZARD_CREATE = `CREATE TABLE IF NOT EXISTS guild_setup_wizard (
  guild_id VARCHAR(32) NOT NULL,
  current_step VARCHAR(32) NOT NULL DEFAULT 'welcome',
  done_steps JSON NULL,
  skipped_steps JSON NULL,
  setup_complete TINYINT(1) NOT NULL DEFAULT 0,
  completed_at TIMESTAMP NULL,
  completed_by VARCHAR(32) NULL,
  updated_by VARCHAR(32) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (guild_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

async function runMigrations(dbName) {
  if (!pool) return;
  for (const [table, column, definition] of MISSING_COLUMNS) {
    try {
      const [rows] = await pool.execute(
        'SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [dbName, table, column],
      );
      if (rows[0]?.n === 0) {
        await pool.execute(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
        console.log(`[db] Migration: added missing column ${table}.${column}.`);
      }
    } catch (err) {
      // Table itself may not exist (e.g. premium tables) — not an error.
      console.warn(`[db] Migration: could not check/add ${table}.${column}:`, err.message);
    }
  }
  try {
    await pool.execute(AUTORESPONDERS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure autoresponders table:', err.message);
  }
  try {
    await pool.execute(EMBEDS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure embeds table:', err.message);
  }
  try {
    await pool.execute(STICKY_MESSAGES_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure sticky_messages table:', err.message);
  }
  try {
    await pool.execute(DASHBOARD_ACCOUNTS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure dashboard_accounts table:', err.message);
  }
  try {
    await pool.execute(GUILD_BOT_IDENTITY_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure guild_bot_identity table:', err.message);
  }
  try {
    await pool.execute(TEMPVC_HUBS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure tempvc_hubs table:', err.message);
  }
  try {
    await pool.execute(LOG_CHANNELS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure log_channels table:', err.message);
  }
  try {
    await pool.execute(GIVEAWAY_WINNERS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure giveaway_winners table:', err.message);
  }
  try {
    await pool.execute(SUPPORT_REPORTS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure support_reports table:', err.message);
  }
  for (const sql of FEATURE_SUGGESTION_TABLES) {
    try { await pool.execute(sql); } catch (err) { console.warn('[db] Migration: could not ensure feature suggestion table:', err.message); }
  }
  // 3.1.0 fan-out backfill: legacy single-post suggestions recorded
  // their one embed on the suggestion row itself. Copy those into
  // feature_suggestion_posts (idempotent) so vote/status syncs keep
  // updating them; still-votable ones fan out to the remaining
  // configured servers on their next sync (featureSuggestions.js).
  try {
    await pool.execute(
      `INSERT IGNORE INTO feature_suggestion_posts (suggestion_id, guild_id, channel_id, message_id)
       SELECT id, guild_id, channel_id, message_id FROM feature_suggestions
        WHERE guild_id IS NOT NULL AND channel_id IS NOT NULL AND message_id IS NOT NULL`,
    );
  } catch (err) {
    console.warn('[db] Migration: could not backfill feature_suggestion_posts:', err.message);
  }
  try {
    await pool.execute(DND_CHARACTERS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure dnd_characters table:', err.message);
  }
  try {
    await pool.execute(DND_INITIATIVE_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure dnd_initiative table:', err.message);
  }
  for (const sql of PIXXIE_TABLES) {
    try { await pool.execute(sql); } catch (err) { console.warn('[db] Migration: could not ensure pixxie table:', err.message); }
  }
  for (const sql of BLACKLIST_TABLES) {
    try { await pool.execute(sql); } catch (err) { console.warn('[db] Migration: could not ensure blacklist table:', err.message); }
  }
  try {
    await pool.execute(WARNS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure warns table:', err.message);
  }
  try {
    await pool.execute(GUILD_DAILY_CHANNEL_STATS_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure guild_daily_channel_stats table:', err.message);
  }
  try {
    await pool.execute(SCHEDULED_MESSAGES_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure scheduled_messages table:', err.message);
  }
  try {
    const { DEPARTED_CREATE } = require('./guildData');
    await pool.execute(DEPARTED_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure departed_guilds table:', err.message);
  }
  try {
    await pool.execute(GUILD_SETUP_WIZARD_CREATE);
  } catch (err) {
    console.warn('[db] Migration: could not ensure guild_setup_wizard table:', err.message);
  }
  await ensureHeistsRefundedStatus(dbName);
  for (const [table, indexName, definition] of MISSING_INDEXES) {
    try {
      const [rows] = await pool.execute(
        'SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?',
        [dbName, table, indexName],
      );
      if (rows[0]?.n === 0) {
        await pool.execute(`ALTER TABLE \`${table}\` ADD ${definition}`);
        console.log(`[db] Migration: added missing index ${table}.${indexName}.`);
      }
    } catch (err) {
      // A duplicate-key failure here means rows already violate the new
      // unique key (e.g. pre-existing duplicate level reminders) — warn
      // and continue; the code path handles it with ON DUPLICATE KEY.
      console.warn(`[db] Migration: could not add ${table}.${indexName}:`, err.message);
    }
  }
  await ensureReactionRolesEmojiCollation(dbName);
  await ensureMessageLogsBulkAction(dbName);
  await ensureTempBansActiveKey(dbName);
}

// 1.15.39: reaction_roles.emoji is compared by the UNIQUE KEY
// uq_reaction_role (guild_id, message_id, emoji). The table ships with
// utf8mb4_unicode_ci (UCA 4.0), under which every emoji added after
// Unicode 4.0 has the SAME collation weight — so inserting a second emoji
// for the same message fails with ER_DUP_ENTRY 1062 even though the emoji
// is different. Verified on MariaDB 10.11 against the exact schema:
// '💻' = '🟢' = '🔵' = '🍄' = '🎵' = '🔔' under utf8mb4_unicode_ci, and
// the 11-row bulk add stored exactly rows 1 (💻) and 6 (▶️ — a pre-4.0
// geometric shape with a real DUCET weight, so it compares different).
// utf8mb4_bin compares exact bytes, which is what a unique emoji key
// needs. Existing installs get the ALTER here on startup; fresh installs
// get it from sql/schema.sql. A failure here only warns — the add path
// surfaces the real error instead (see reactionRoles.js).
async function ensureReactionRolesEmojiCollation(dbName) {
  try {
    const [rows] = await pool.execute(
      'SELECT COLLATION_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [dbName, 'reaction_roles', 'emoji'],
    );
    const collation = rows?.[0]?.COLLATION_NAME;
    if (!collation) return; // Table/column absent — nothing to fix.
    if (collation === 'utf8mb4_bin') return;
    await pool.execute('ALTER TABLE `reaction_roles` MODIFY `emoji` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL');
    console.log(`[db] Migration: reaction_roles.emoji collation ${collation} -> utf8mb4_bin (emoji unique key).`);
  } catch (err) {
    console.warn('[db] Migration: could not fix reaction_roles.emoji collation:', err.message);
  }
}

// 2.0.0 (H-07): heists.status gains 'refunded' for forming heists
// whose buy-ins the startup sweep returned. Only ALTERs when the value
// is absent, so existing installs get it once and fresh installs (whose
// CREATE already includes it) are untouched.
async function ensureHeistsRefundedStatus(dbName) {
  try {
    const [rows] = await pool.execute(
      'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [dbName, 'heists', 'status'],
    );
    const columnType = rows?.[0]?.COLUMN_TYPE;
    if (!columnType) return; // Table absent — nothing to fix.
    if (columnType.includes("'refunded'")) return;
    await pool.execute("ALTER TABLE `heists` MODIFY `status` ENUM('forming','success','failed','refunded') NOT NULL DEFAULT 'forming'");
    console.log('[db] Migration: heists.status gained the refunded value.');
  } catch (err) {
    console.warn('[db] Migration: could not add heists.status refunded value:', err.message);
  }
}

// 2.0.0 (M-21): message_logs.action gains 'bulk_deleted' for the
// MessageBulkDelete summary row (sql/premium.sql has it for fresh
// installs). Existing installs get the ALTER here on startup; a failure
// only warns — the bulk handler's INSERT then fails silently, exactly as
// an unlogged bulk delete did before, and the modlog embed still posts.
async function ensureMessageLogsBulkAction(dbName) {
  try {
    const [rows] = await pool.execute(
      'SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [dbName, 'message_logs', 'action'],
    );
    const columnType = rows?.[0]?.COLUMN_TYPE;
    if (!columnType) return; // Table/column absent — nothing to fix.
    if (columnType.includes('bulk_deleted')) return;
    await pool.execute("ALTER TABLE `message_logs` MODIFY `action` ENUM('deleted','edited','bulk_deleted') NOT NULL");
    console.log('[db] Migration: message_logs.action gained bulk_deleted (M-21).');
  } catch (err) {
    console.warn('[db] Migration: could not add bulk_deleted to message_logs.action:', err.message);
  }
}

// 2.0.0 (L-17): temp_bans gains a unique key on active rows so two
// concurrent /tempban calls cannot insert duplicate active rows for the
// same user in the same guild. MySQL has no partial unique index, so the
// key is on a generated column that holds 'guild_id:user_id' while the
// row is active (unbanned = 0 AND cancelled = 0) and NULL otherwise —
// NULLs never collide in a unique index, so expired/cancelled rows (and
// a later tempban for the same user) are unaffected. Fresh installs get
// both from sql/schema.sql. A failure only warns; recordTempban's
// duplicate-key handling covers the race meanwhile.
async function ensureTempBansActiveKey(dbName) {
  try {
    const [indexRows] = await pool.execute(
      'SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?',
      [dbName, 'temp_bans', 'uq_temp_bans_active'],
    );
    if (indexRows?.[0]?.n) return; // Already there.
    const [colRows] = await pool.execute(
      'SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
      [dbName, 'temp_bans', 'active_key'],
    );
    if (!colRows?.[0]?.n) {
      await pool.execute(
        'ALTER TABLE `temp_bans` ADD COLUMN `active_key` VARCHAR(70) GENERATED ALWAYS AS '
        + "(CASE WHEN unbanned = 0 AND cancelled = 0 THEN CONCAT(guild_id, ':', user_id) ELSE NULL END) STORED",
      );
    }
    await pool.execute('ALTER TABLE `temp_bans` ADD UNIQUE KEY `uq_temp_bans_active` (`active_key`)');
    console.log('[db] Migration: temp_bans gained unique key uq_temp_bans_active (L-17).');
  } catch (err) {
    console.warn('[db] Migration: could not add temp_bans active unique key:', err.message);
  }
}

function isEnabled() { return enabled; }

// mysql2 throws on an undefined bind param ("Bind parameters must not
// contain undefined") — one bad value used to fail the query and warn once
// as if logging had stopped. Coerce undefined to SQL NULL here, at the one
// choke point every query passes through, so no caller can break DB logging
// (or any other query) that way again. Callers whose columns are NOT NULL
// must still supply a real fallback themselves — a NULL into a NOT NULL
// column fails in MySQL instead, which query() catches and returns null
// for, exactly as before.
function sanitizeParams(params) {
  return Array.isArray(params) ? params.map((p) => (p === undefined ? null : p)) : params;
}

async function query(sql, params = []) {
  if (!enabled || !pool) return null;
  try {
    const [rows] = await pool.execute(sql, sanitizeParams(params));
    return rows;
  } catch (err) {
    // M-02: throttle the warning (at most once an hour) instead of a
    // permanent latch — a degraded DB stays visible, but a failing query
    // every second does not spam the log. The running count + last error
    // are exposed via getHealth() for the health endpoint.
    queryErrors += 1;
    lastErrorMessage = err.message || String(err);
    lastErrorAt = new Date().toISOString();
    if (Date.now() - lastWarnAt >= WARN_THROTTLE_MS) {
      lastWarnAt = Date.now();
      console.warn(`[db] Query failed (${queryErrors} total failures, most recent: ${lastErrorMessage})`);
    }
    return null;
  }
}

// DB health for the health endpoint (M-02): whether the pool is up, how
// many queries have failed since startup, and the most recent failure.
function getHealth() {
  return { enabled, queryErrors, lastErrorAt, lastErrorMessage };
}

// Same as query(), but the caller gets the real error instead of null:
// { rows, error } where error is { code, errno, sqlMessage, message } or
// null. Used by paths that must distinguish "no rows" from "the query
// failed" (1.15.39: the reaction-role INSERT). query() keeps swallowing
// for the logging/stats callers that treat any failure as "DB down".
async function queryDetailed(sql, params = []) {
  if (!enabled || !pool) return { rows: null, error: null };
  try {
    const [rows] = await pool.execute(sql, sanitizeParams(params));
    return { rows, error: null };
  } catch (err) {
    return { rows: null, error: { code: err.code || null, errno: err.errno || null, sqlMessage: err.sqlMessage || null, message: err.message || String(err) } };
  }
}

// --- Command logging + counters -------------------------------------------------

async function logCommand({ guildId, userId, username, commandName, channelId, success, errorMessage }) {
  if (!enabled) return;
  // command_logs.user_id / command_name are NOT NULL in the schema, and
  // user_stats keys on (user_id, guild_id) — so a missing identity cannot
  // be written as NULL (that would only turn the mysql2 undefined error
  // into a NOT NULL violation). Use a sentinel instead, so the row still
  // lands and both counters still run. The caller (interactionCreate.js)
  // already guards these; this is the backstop for any future caller.
  const safeUserId = userId ?? 'unknown';
  const safeCommand = commandName ?? 'unknown';
  await query(
    'INSERT INTO command_logs (guild_id, user_id, username, command_name, channel_id, success, error_message) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [guildId || null, safeUserId, username || null, safeCommand, channelId || null, success ? 1 : 0, errorMessage || null],
  );
  // Counters: one upsert per guild + per user.
  await query(
    'INSERT INTO guild_stats (guild_id, commands_used) VALUES (?, 1) ON DUPLICATE KEY UPDATE commands_used = commands_used + 1, updated_at = CURRENT_TIMESTAMP',
    [guildId || 'DM'],
  );
  await query(
    'INSERT INTO user_stats (user_id, guild_id, commands_used, last_seen) VALUES (?, ?, 1, CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE commands_used = commands_used + 1, last_seen = CURRENT_TIMESTAMP',
    [safeUserId, guildId || 'DM'],
  );
}

async function incrementSongsPlayed(guildId) {
  if (!enabled) return;
  await query(
    'INSERT INTO guild_stats (guild_id, songs_played) VALUES (?, 1) ON DUPLICATE KEY UPDATE songs_played = songs_played + 1, updated_at = CURRENT_TIMESTAMP',
    [guildId],
  );
}

async function incrementMembersJoined(guildId) {
  if (!enabled) return;
  await query(
    'INSERT INTO guild_stats (guild_id, members_joined) VALUES (?, 1) ON DUPLICATE KEY UPDATE members_joined = members_joined + 1, updated_at = CURRENT_TIMESTAMP',
    [guildId],
  );
}

async function incrementWarns(guildId, userId) {
  if (!enabled) return;
  await query(
    'INSERT INTO user_stats (user_id, guild_id, warns) VALUES (?, ?, 1) ON DUPLICATE KEY UPDATE warns = warns + 1',
    [userId, guildId],
  );
}

// --- Reads ----------------------------------------------------------------------

async function getGlobalStats() {
  if (!enabled) return null;
  const totals = await query('SELECT COUNT(*) AS total_commands, SUM(success) AS successes FROM command_logs');
  const top = await query('SELECT command_name, COUNT(*) AS uses FROM command_logs GROUP BY command_name ORDER BY uses DESC LIMIT 10');
  const songs = await query('SELECT COALESCE(SUM(songs_played), 0) AS songs FROM guild_stats');
  const guilds = await query('SELECT COUNT(*) AS guilds FROM guild_stats');
  const users = await query('SELECT COUNT(*) AS users FROM user_stats');
  return {
    totalCommands: totals?.[0]?.total_commands || 0,
    successes: totals?.[0]?.successes || 0,
    songsPlayed: songs?.[0]?.songs || 0,
    guilds: guilds?.[0]?.guilds || 0,
    users: users?.[0]?.users || 0,
    topCommands: top || [],
  };
}

async function getGuildStats(guildId) {
  if (!enabled) return null;
  const rows = await query('SELECT commands_used, songs_played, members_joined FROM guild_stats WHERE guild_id = ?', [guildId]);
  const warns = await query('SELECT COUNT(*) AS warns FROM warns WHERE guild_id = ?', [guildId]);
  return {
    commandsUsed: rows?.[0]?.commands_used || 0,
    songsPlayed: rows?.[0]?.songs_played || 0,
    membersJoined: rows?.[0]?.members_joined || 0,
    warns: warns?.[0]?.warns || 0,
  };
}

async function getUserStats(userId, guildId) {
  if (!enabled) return null;
  const rows = await query('SELECT commands_used, warns, last_seen FROM user_stats WHERE user_id = ? AND guild_id = ?', [userId, guildId]);
  return rows?.[0] || { commands_used: 0, warns: 0, last_seen: null };
}

async function getTopCommands(guildId, limit = 10) {
  if (!enabled) return null;
  return query(
    'SELECT command_name, COUNT(*) AS uses FROM command_logs WHERE guild_id = ? GROUP BY command_name ORDER BY uses DESC LIMIT ?',
    [guildId, limit],
  );
}

async function getTopUsers(guildId, limit = 10) {
  if (!enabled) return null;
  return query(
    'SELECT user_id, username, COUNT(*) AS uses FROM command_logs WHERE guild_id = ? GROUP BY user_id, username ORDER BY uses DESC LIMIT ?',
    [guildId, limit],
  );
}

async function closePool() {
  if (pool) { try { await pool.end(); } catch {} pool = null; enabled = false; }
}

// Run fn inside a real MySQL transaction: fn receives a query(sql, params)
// bound to one pooled connection. Commit on success, rollback on any
// error (rethrown). Used for atomic swaps (trades) so a failed trade can
// never duplicate items or coins. Returns fn's return value, or null if
// the DB is unavailable.
async function withTransaction(fn) {
  if (!enabled || !pool) return null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const txQuery = async (sql, params = []) => {
      const [rows] = await conn.execute(sql, sanitizeParams(params));
      return rows;
    };
    const result = await fn(txQuery);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch {}
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  initDatabase, isEnabled, query, queryDetailed, runMigrations, logCommand, withTransaction,
  incrementSongsPlayed, incrementMembersJoined, incrementWarns,
  getGlobalStats, getGuildStats, getUserStats, getTopCommands, getTopUsers,
  closePool, getHealth,
};
