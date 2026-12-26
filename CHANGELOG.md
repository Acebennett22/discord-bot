# Changelog

All notable changes to Ace's Discord Bot are documented here, in
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) style. The version
in `package.json` is the source of truth for the current release — every
version below must match a `package.json` version, and the dashboard
`/version` page renders from this file.

## [3.2.8] - 2026-12-26

### Changed — deprecated/dead-code cleanup (no behavior change)
- Audited dependencies (`npm outdated`: only node-cron behind,
  updated 4.6.1 → 4.6.2 within its major; `npm audit` is blocked
  by the registry policy in this environment, so no advisory
  result), deprecated discord.js APIs (none in use — `ephemeral`
  shorthand is already translated to `flags` centrally in
  `src/utils/ephemeral.js` since 2.2.37, no `fetchReply`,
  `MessageEmbed`, `Intents.FLAGS`, or deprecated select-menu
  builders), deprecated Node APIs (none), TODO/FIXME (none), and
  dead code (ESLint `no-unused-vars` clean; the historical
  `tmp/verify-*.js` archive stays per README). New
  `tests/codeCleanup.test.js` guards the deprecated-API list.
  No command definition changed, so no `npm run deploy` needed.

## [3.2.7] - 2026-12-24

### Fixed — music/command error logging actually diagnosable
- Investigated the Dec 24 Staff Errors music rows (#9691-#9744,
  `/play ...: failed`, `No active music player in guild ...`, plus
  auto-translate #9745 webhook `channel_id required`): none of those
  message strings, command names (`autotranslate`), or the earlier
  `[MusicNode] Player ... disconnected` row exist anywhere in this
  codebase or its git history — this bot's music is
  @discordjs/voice + @distube/ytdl-core with no Lavalink/MusicNode
  backend, and its auto-translate replies with an embed, never a
  webhook. Those rows are being written to the shared `error_logs`
  table by another process/bot, not by Oracle Raven; no code change
  here can stop them (check what else on the server shares the bot
  database).
- What was fixable here: `/music play` failures were only
  `console.error`'d and never reached Staff Errors at all — they now
  log there with the real error. Command-dispatcher and music error
  rows now use a shared `describeError()` (error name + code +
  message + cause chain) instead of bare `err.message`, so a terse
  library error like "failed" keeps its Discord/voice/network code.
  New rows are tagged `context.source: oracle-raven` so they can be
  told apart from foreign rows in the same table.
- Deploy: `git pull`, restart the bot and dashboard. No command
  definition changed, so no `npm run deploy`.

## [3.2.6] - 2026-12-24

### Added — full changelog history backfill
- `/changelog-refresh all:true` (or `version:all`) posts the entire
  changelog history from the beginning, oldest to newest, into the
  server's configured changelog channel — for a new server or a new
  #changelog channel. Public command: any admin with Manage Server
  can run it in their own server; it only posts to that server's
  changelog channel (dashboard Log Channels tab). Entries are packed
  into chunked embed messages within Discord's limits and sends are
  paced, with progress reported while it runs. Versions already
  posted in the channel are detected and skipped, so re-running
  resumes instead of duplicating; if sending fails partway, the reply
  says where it stopped. One backfill per server at a time.
- Deploy: `git pull`, `npm run deploy` (command definition changed —
  new `all` option), restart the bot and dashboard.

## [3.2.5] - 2026-12-24

### Changed — role panels restyled, embed stays in sync
- Role-menu and reaction-role panels now use a Longhouse-style embed
  in Oracle Raven brand colors: emoji title, flavor description,
  brand-purple border (`#a36ad8`, the dashboard `--primary`), the
  roles as a vertical list in embed fields (one per line, emoji +
  role mention per role, requirements noted), the Oracle Raven logo
  as thumbnail and footer icon, and a footer explaining the toggle.
- Fixed the stale panel body: `/role menu add`/`remove` (and the
  reaction-role add/remove commands and dashboard mapping changes)
  only refreshed the dropdown/buttons, so a live menu kept reading
  "No roles yet" above its options. Every add/remove now rebuilds
  the embed from the stored options too; removing the last option
  clears the dropdown/buttons instead of leaving them stale.
- Abbreviated dropdown labels expand to the role's full name when
  they are clearly a shortening of it ("Announce" → Announcements,
  "Bot" → Bot Updates, "Give" → Giveaways); custom labels are kept.
- Panels posted before this release restyle themselves in place on
  first click/select after deploy — no recreate needed. A custom
  panel color set from the dashboard is preserved.
- Deploy: `git pull`, restart the bot and dashboard (no
  command-definition change, no `npm run deploy` needed).

## [3.2.4] - 2026-12-24

### Fixed — role panels in read-only channels
- `/reactionroles setup` and `/role menu create` in a read-only
  channel (@everyone denied Send Messages, no allow overwrite for
  the bot's role) returned the generic "Something went wrong
  running that command" — the channel deny blocks the bot too, so
  posting the panel threw Missing Permissions. Both commands now
  check the bot's effective View Channel / Send Messages / Embed
  Links permissions in the target channel first and reply naming
  what is missing and how to grant it. Role-menu create checks
  before its database insert (and rolls the menu back if posting
  still fails), so no orphan menu is left behind; reaction-roles
  setup likewise reports a refused panel/button update instead of
  the generic error. Deploy: `git pull`, restart the bot (no
  command-definition change, no `npm run deploy` needed). To use
  the panels in a read-only channel, grant the bot's role View
  Channel, Send Messages, and Embed Links there.

## [3.2.3] - 2026-12-24

### Changed — wording cleanup
- Removed comparisons to other products from the changelog,
  README, dashboard pages, code comments, and listing copy;
  features are now described in their own terms (per-type log
  channels, web dashboard, application forms, live stat
  channels). No behavior changes.

## [3.2.2] - 2026-12-24

### Changed — support server wired in
- Support server invite (https://discord.gg/a6mDwgvD4q) added to
  `docs/listing-copy.md` (TODO cleared) and
  `docs/public-hosting.md`; `config.example.json` now defaults
  `dashboard.supportServerUrl` to it. Existing installs: set
  `dashboard.supportServerUrl` in config.json to the same invite
  and restart the dashboard.

## [3.2.1] - 2026-12-24

### Fixed — public-hosting audit follow-ups
- **Blacklist enforcement everywhere**: button/modal handlers,
  message handlers (custom commands, FAQ, modmail, AI channel, XP),
  and dashboard feature suggestions now check the blacklist — it
  previously only covered slash/context-menu commands.
- **Invite permissions corrected** to **10223585979638**: drops
  unused Use Voice Activity, adds Create Guild Expressions (emoji
  add/steal creation). Still no Administrator / Mention Everyone.
  Update `dashboard.invitePermissions` in config.json to match.
- **Dashboard**: support-report limiter (5/hour), suggest-vote
  limiter (30/min), header/footer Add to Server + Support links,
  brand logo goes to the landing page, richer `/added` page, and
  opt-in invite redirect (`dashboard.inviteRedirect`, only after
  registering `<publicUrl>/added` in the Developer Portal).
- **Wizard**: automod step prefilled ON + block invites for
  brand-new guilds (the blurb already promised that safe start).
- **Caps**: music queue-cap race re-checked after resolve, track
  duration cap 120 min (`music.maxTrackMinutes`); giveaways max
  10 active/guild and 30-day duration; applications max 3 pending
  per user per form; reminders max 25 pending per user per guild;
  suggestion/feature votes throttled to 1 per 2s per user
  (cross-server embed edit amplification).
- **Sharding timer safety**: global-DB loops (birthdays, bump,
  daily trivia, MC widgets, lottery, countdowns, scheduled events,
  stream checker, game-server checker, startup sweep) run on
  shard 0 only — no duplicate posts or lottery double-pay past
  1 shard. Stream/game-server announcements deliver via REST
  fetch; 24/7 voice and temp-VC sweep are owning-shard only.
- Listing copy: Facebook/TikTok stream tracking is manual-only and
  poll charts post at poll end — copy corrected.

### Deploy notes
- `git pull`, restart bot + dashboard. No `npm run deploy` (no
  command definitions changed), no `npm install`, no SQL.
- Update `dashboard.invitePermissions` in config.json to
  10223585979638.

## [3.2.0] - 2026-12-24

### Added — public hosting prep
- **Public landing page**: the logged-out dashboard home now shows
  feature cards, a two-minute get-started, and support/donate/
  privacy/terms links. Optional `dashboard.supportServerUrl`
  (discord.gg invite) shows a Support server link; unset links
  `/support`.
- **Least-privilege invite**: default `dashboard.invitePermissions`
  is now **10223585979638** (audited against actual feature use:
  adds View Audit Log for anti-nuke, Add Reactions, Read Message
  History, Move Members, Manage Threads/Emojis, Manage Server for
  invite tracking; still no Administrator, no Mention Everyone).
  An existing config.json value overrides the default — update it
  there too. `GuildInvites` gateway intent added (invite
  create/delete events never fired without it).
- **Data retention + purge**: removing the bot records the
  departure; the guild's data (every `guild_id` table discovered
  live, child tables, transcript/backup/avatar files, warns.json
  keys) is purged after `publicHosting.dataRetentionDays`
  (default 30) unless re-added first. Daily shard-0 sweep;
  `/owner purge-guild guild_id confirm:true` purges immediately
  for privacy requests. Guild blacklist and global feature
  suggestions survive (origin metadata scrubbed).
- **Abuse limits**: command rate limits (10/10s burst, 30/min per
  user, 120/min per guild, `config.rateLimits`, owner exempt);
  music 5 queued tracks per person (`music.maxTracksPerUser`,
  playlist loads exempt); in-server suggestions 3/hour/user;
  Discord feature suggestions 5/hour/user (matching dashboard);
  AI is now opt-in per guild for `/ai ask` too (was: any guild
  could spend the operator key) with per-user (20/day) and
  bot-wide (500/day) caps (`ai.userDailyLimit`,
  `ai.globalDailyLimit`).
- **Anti-nuke default-safe**: ON for brand-new guilds (existing
  guilds keep their setting).
- **Privacy fix**: deleted/edited message content is now stored
  only when the guild configured a message log channel (the code
  previously stored it regardless; the privacy page already
  promised opt-in). Message logs older than 90 days are deleted
  by the daily sweep. Privacy/Terms updated (economy, analytics,
  feature suggestions, 30-day purge, contact email, rate limits,
  virtual-currency and donation terms).
- **Docs**: `docs/public-hosting.md` (manual Developer Portal /
  App Directory / top.gg steps, abuse controls, retention,
  sharding thresholds) and `docs/listing-copy.md` (paste-ready
  top.gg + App Directory copy, tags, links). Nothing submitted.
- **Sharding**: daily DB backup now shard-0 only (was: every shard
  dumped the same DB). Sharding itself already auto-scales.

### Deploy notes
- `git pull`, `npm run deploy` (new `/owner purge-guild`), restart
  bot + dashboard. No `npm install`, no manual SQL
  (`departed_guilds` self-heals; mirrored in `sql/schema.sql`).
- In config.json: update `dashboard.invitePermissions` to
  10223585979638 (or delete the key), optionally set
  `dashboard.supportServerUrl`, `publicHosting.dataRetentionDays`,
  `rateLimits`, `ai.globalDailyLimit`/`userDailyLimit`.
- Manual (Ace): Developer Portal Public Bot ON + privileged
  intents, ToS/privacy URLs, support server, App Directory and
  top.gg submissions — see `docs/public-hosting.md`.

## [3.1.2] - 2026-12-24

### Changed — donations default to the BNS donate page
- **`/donate` and `/utility donate` now link
  https://blairsvillenetworksolutions.xyz/donate by default.** The
  "donations aren't set up yet" state is gone: unset, empty, or
  invalid `donateUrl` in config.json falls back to the Blairsville
  Network Solutions donate page (`DEFAULT_DONATE_URL` in
  `src/utils/donate.js`), so the Donate button always works. A valid
  `donateUrl` still overrides the default. `config.example.json`
  documents the default; donate tests updated for the fallback and
  override behavior.

### Deploy notes
- `git pull`, restart bot + dashboard. No `npm run deploy` (no
  command definition changed), no `npm install`, no SQL. Nothing to
  set in config.json unless overriding the donate link.

## [3.1.1] - 2026-12-24

### Added — auto setup wizard
- **Per-guild setup wizard** on the dashboard
  (`/guilds/:id/setup-wizard`, Manage Guild gated like every settings
  page): 12 plain-language steps — welcome/goodbye, logging/modlog,
  automod, tickets, leveling, reaction roles, suggestions channel,
  birthday channel, starboard, temp voice, verification, feature
  toggles. Each step explains the feature, configures it inline with
  channel/role pickers, and offers Back / Skip / Save & next with a
  progress indicator and a step sidebar.
- **No parallel config storage**: every step writes through the same
  save paths and keys as its settings tab (guild settings, premium
  settings, automod, log channels, reaction-role mappings, temp VC
  hubs, per-guild feature toggles). Skipping a step changes nothing
  but wizard progress; safe defaults are pre-filled from current
  settings, and half-on states (e.g. verification on with no channel
  or role) are refused instead of saved broken.
- **Resume + summary**: progress persists per guild in the new
  `guild_setup_wizard` table (self-heals on startup, mirrored in
  `sql/schema.sql`), so leaving mid-wizard resumes on the same step.
  The final summary lists set/skipped steps with links to tweak each
  one; finishing sets the guild's setup-complete flag and is
  audit-logged (`setup-wizard.complete`). The General settings page
  shows Run setup wizard / Resume / Re-run setup accordingly, and
  the settings sidebar links the wizard.
- **`/utility setup` with no options** now replies with the wizard
  link for that server (its description updated). A new top-level
  `/setup` command is not possible — the flat name `setup` is already
  taken by `/utility setup` and consolidation refuses duplicate flat
  names — so the wizard hangs off the existing command; the options
  form of `/utility setup` is unchanged.

### Added — donations
- **Donations, config-driven**: set `donateUrl` in config.json (Ko-fi /
  PayPal / Cash App / …; documented in `config.example.json`) and it
  appears as the button on the new centered dashboard **`/donate`**
  page and in **`/utility donate`** (embed + link button; utility
  parent, no doubled name). Header and footer link Donate. Unset or
  invalid `donateUrl` = both say donations aren't set up yet, with no
  broken link. No URL is hardcoded.

### Changed — dashboard mobile/tablet polish
- Responsive pass across settings/module pages, staff, suggest,
  analytics, scheduled, and the wizard: breakpoints at ~1024px
  (tablet landscape — sidebar + content, two-column grids), ~820/768px
  (tablet portrait — layout stacks, grids/stat tiles stay two-up,
  wizard steps go two-column), and ~640/480px phone (header nav
  collapses to one scrollable row, wizard steps become a swipeable
  strip, ~44px tap targets, 16px form text so iOS doesn't zoom,
  tables scroll inside their panel instead of forcing page overflow
  at ~375px). Fixed-layout tables (errors/streams/transcripts) get a
  floor width so they scroll rather than crush.
- **`/suggest` and `/support` (report a bug) are centered**: one
  readable content column (780px max) centered in the dashboard at
  phone/tablet/desktop, hero centered, form centered under it.

### Tests
- 37 new tests (159 total): wizard state
  transitions (save/skip/back/goto/finish/restart/resume), skip
  leaves settings untouched (route wiring), save patches write the
  same keys as the settings pages, feature-toggle diffing (global-off
  never written), summary/finish rules, plus donateUrl
  normalization, `/utility donate` unset/set behavior, and page/link
  wiring (`tests/donate.test.js`).

### Deploy notes
- `git pull`, `npm run deploy` (new `/utility donate` command + the
  `/utility setup` description changed), restart bot + dashboard.
  Optionally set `donateUrl` in config.json to turn donations on. No `npm install` (no new
  dependencies), no manual SQL (`guild_setup_wizard` self-heals on
  startup in both processes). Set `dashboard.publicUrl` in
  config.json if it isn't already, so `/utility setup` links the
  wizard with an absolute URL.

## [3.1.0] - 2026-12-24

The big update: every remaining code-review fix, tests/CI, lint, and
four new features in one release. (2.2.34–2.2.37 shipped earlier the
same day; everything below is new in 3.1.0.)

### Added — features
- **Server analytics** dashboard page: 7/30/90-day member growth,
  joins/leaves, message/command activity, top channels/commands,
  inline SVG charts. New daily channel counters (batched, flushed
  every 10 min) + idempotent backfill from existing logs; per-channel
  message history starts with this release.
- **Settings backup/export**: one-click JSON export of a guild's
  settings (known keys only, no secrets) and import with validation,
  diff preview, and confirm; cross-guild imports warn on channel/role
  IDs that don't exist in the target; export/import audited.
- **Health/uptime alerts**: owner DMs on gateway disconnect, shard
  process death, and error-rate spikes, with grace windows (deploy
  restarts stay silent), one alert per incident + one recovery.
  Configurable under `health.alerts` in config.json.
- **Scheduled messages/announcements**: dashboard CRUD with
  once/daily/weekly recurrence, IANA timezone (DST-correct wall
  time), embed support, preview, pause/resume; missed runs send
  once if recent, never burst. Same table as `/tools schedule`.
- **Suggestion fan-out**: feature suggestions now post automatically
  to every server with a suggestions channel configured; votes and
  staff status sync all copies, buttons removed everywhere when
  added/declined. Dashboard server-pick removed.

### Fixed — code review
- **One command catalog**: help, docs, dashboard, and commandNames
  all build from `commandCatalog()`; `/help` no longer misses
  parents/standalones, docs include factory kinky commands,
  `/owner reload` reloads context menus, unknown command folder or
  >25 subcommands fails startup with a clear error.
- **Flat-command string sweep**: 338 user-facing strings updated to
  consolidated names (`/music play`, `/birthday set`, presence,
  descriptions); stale counts and "Vikings Hall Clerk" persona fixed.
- **Helper dedupe**: shared `utils/time.js`
  (parseDuration/formatUptime/parseMessageRef) and `utils/safeStart.js`;
  duplicate welcome-channel handler merged; warns mirror records the
  real moderator (JSON stays primary — see code note).
- **Schema self-heal**: all 95 ALTER-note columns (+3) now in
  `MISSING_COLUMNS`; guides no longer instruct manual ALTERs.

### Changed — tests, CI, lint, docs
- **122 tests** (`node:test`, `npm test`) covering catalog invariants,
  routing, help, feature suggestions, time helpers, analytics,
  settings backup, health alerts, scheduled messages, fan-out.
  GitHub Actions CI on push/PR: syntax sweep, lint, tests,
  check-deploy, audit (non-blocking).
- **ESLint + Prettier** configs matching existing style; 487 lint
  findings fixed including an undefined-`infoEmbed` crash bug.
  `npm run lint|format|check`. Repo not mass-reformatted.
- README refreshed (Oracle Raven, Node ≥22.12, setup/tree/features);
  `dashboard-preview.html` and stale tmp codemods deleted (including
  a dangerous-to-rerun ephemeral codemod); CODE_REVIEW_2.0.0 archived.

### Deploy notes
- `git pull`, `npm install` (devDeps for lint/test included),
  `npm run deploy` (command description text changed), restart
  bot + dashboard. Tables/columns self-heal; no manual SQL.
- Optional: set `health.alerts` in config.json (defaults are sane;
  needs `ownerId` set). Saved presence strings in config.json keep
  old text until edited.

## [2.2.37] - 2026-12-24

### Changed
- Deprecated discord.js APIs swept:
  - `fetchReply: true` → `withResponse: true` + `response.resource.message`
    (norse quiz, norse whichgod — including its `btn.update` path — and
    the reply auto-delete wrapper, which still returns the message to
    callers as before).
  - `deleteMessageDays` → `deleteMessageSeconds: days * 86400`
    (`/ban`, `/tempban`; the 0–7 day option range is unchanged).
  - `role.color` → `role.colors.primaryColor` in `/color-add`. The
    dashboard's raw-REST role reads keep using the REST `color` field,
    which is not deprecated.
  - Stripped the no-op `ephemeral` from all 73 `editReply` sites
    (visibility is fixed by the original reply/defer).
- `ephemeral` → `flags` is translated centrally instead of rewriting
  ~1,300 call sites: `eventHandler.invoke()` — the single choke point
  for all 25 InteractionCreate listeners, registered before any
  component/modal collector — patches each interaction once
  (`patchInteractionEphemeral` in `src/utils/ephemeral.js`).
  `reply`/`deferReply`/`followUp` get `flags: MessageFlags.Ephemeral`
  merged into any existing flags (number/array/string/bitfield; no
  current call site passes `flags`, so no double-flag conflicts);
  `editReply`/`update`/`deferUpdate`/`showModal` have `ephemeral`
  stripped. Caller option objects are never mutated. Call sites keep
  writing `{ ephemeral, ... }`; discord.js only sees `flags`, so the
  deprecation warning is gone.
- Ephemeral policy alignment: the error/validation/setup replies in
  `interact`, `nickname`, `guess-setup`, `hangry-leaderboard`,
  `hangrygames`, `sentence-setup`, `marry`, `reputation`, and `norse`
  (26 sites) now follow the per-guild ephemeral toggle like the rest
  of the bot instead of hardcoding `ephemeral: true`. Deliberately
  left hardcoded (private-by-design, per the public-replies rule's
  private/spam exceptions): kinky `autodelete`/`optout` and
  `kinkyAction` gating (personal NSFW opt-out status), and the norse
  quiz "not yours" per-click button reply. The 15 bare `deferReply()`
  sites (hug/kiss/slap/interact, catfight, marry, reputation, facts,
  norse ragnarök, and the `animate` reveal helper) are public-by-design
  fun/game content and stay public — following the toggle would hide
  them by default.

### Deploy notes
- `git pull`, restart bot + dashboard. No `npm install`, no
  `npm run deploy` (no command definitions changed), no database
  changes. Guilds that turned ephemeral replies off will now see the
  aligned commands' error replies publicly, matching every other
  command.

## [2.2.36] - 2026-12-24

### Fixed
- Context-menu command toggles now actually disable: the dashboard
  catalog is scanned from filenames, so it saved toggles as
  `bookmark-message` / `translate-message`, while the bot only ever
  checked slash commands — `contextMenuInteraction.js` never called
  `isCommandEnabled` at all. It now enforces command + feature toggles
  (owner bypass, disabled reply, and command-log entry, mirroring
  `interactionCreate`), and `isCommandEnabled` checks both the display
  name (`Bookmark message`) and the dashboard filename key, so toggles
  already saved in the dashboard take effect. `Translate message` is
  now mapped to the `translate` feature (only `Bookmark message` was).
- `admin` and `moderation` added to `FEATURES` in `featureToggles.js`:
  commands were mapped to them (`serverbackup`, `slowmode`, `snipe`,
  …) but they were missing from the list the dashboard validates
  against, so those features could never be toggled from Staff →
  Features.

### Changed
- Per-guild command prefix is now labelled **not active yet** in
  Bot Identity settings, and the misleading "applies when the bot
  restarts" note is gone — the prefix is only stored; the bot does
  not respond to prefix commands.
- Removed the dead `ticketPanelChannelId` guild setting (no UI ever
  set it and nothing read it): dropped from `guildSettings.js`
  defaults/read/write. The `guild_settings.ticket_panel_channel_id`
  column is left in place — the startup self-heal only adds columns,
  there is no safe drop pattern, and an unused nullable column is
  harmless.
- Removed dead exports (verified unused by grep): `warns.clearWarns`,
  `musicQueue.setFilterOnly`, `messageHandled.markHandled` (the atomic
  `tryClaim` replaced it), `polls.saveVotes` (the atomic
  `setVote`/`removeVote` replaced it), and the write-only
  `parent.perms` Set in the consolidate router (per-child `perms` is
  what the permission gate reads). Old `tmp/verify-*` scripts that
  referenced `markHandled`/`saveVotes` were left untouched.

### Deploy notes
- `git pull`, restart bot + dashboard. No `npm install`, no
  `npm run deploy` (no command definitions changed), no database
  changes. Existing dashboard toggles for Bookmark/Translate message
  start working as soon as the bot restarts.

## [2.2.35] - 2026-12-24

### Fixed
- Fresh-install schema drift: `guild_settings.nsfw_delete_minutes` is
  now in the `CREATE TABLE` in `sql/schema.sql` (it only existed as a
  startup self-heal); `economy_users` is defined with the identical
  full column set (streak columns, timestamps, balance index) in both
  `sql/schema.sql` and `sql/premium.sql`, so install order no longer
  matters; `kinky_optouts` and `norse_daily` CREATEs added to
  `sql/schema.sql` (they only existed as runtime self-heals, which
  stay for existing installs). README manual setup now runs
  `sql/premium.sql` as well as `sql/schema.sql`.
- `config.example.json` no longer ships live-looking values: dashboard
  `publicUrl` is `""` (was `https://bot.example.com`, which a fresh
  install would have used for OAuth/invite/setup links) and
  `gameServers.custom` is `[]` (was placeholder Minecraft/Rust hosts
  the checker polled every 5 minutes). The entry shape is documented
  in a `_note`, along with `gameServers.mcStatusIntervalSeconds`
  (Minecraft widget refresh, default 300 — now also in the example
  config and README).
- The setup wizard's Dashboard step can now set the public URL, as
  the guides always claimed: validated as a full http(s) URL (or
  blank for localhost-only), shown on the review step, and a
  still-default localhost redirect URI follows it to
  `<publicUrl>/callback` on save.
- `deploy/nginx/ace-bot.conf` is a real template again: the
  production domain and LAN-specific network notes are replaced with
  the `bot.example.com` placeholder the guides tell you to sed-replace.
  **Do not copy it over the live server config** without re-applying
  your domain — Certbot's 443 block lives only in the live copy.
- Removed dead config keys nothing ever read (the old remote-setup /
  setup-via-domain dashboard flags) from `config.example.json` and
  the docs. Copies left in an existing `config.json` are ignored.
- `express-rate-limit` now uses the named `rateLimit` export (the
  default export printed a deprecation warning on dashboard boot).

### Changed
- helmet 8 → 9 (unblocked by the server's Node 22 upgrade);
  `engines` is now `>=22.12.0` and the deployment guide installs
  Node 22. `package-lock.json` updated via `npm install`.
- `.gitignore` now covers `transcripts/` (generated ticket transcript
  HTML) and `.env*`.

### Deploy notes
- `git pull`, **`npm install`** (helmet 9; requires Node ≥ 22.12 —
  already on the server), restart bot + dashboard. No
  `npm run deploy` (no command definitions changed). No database
  changes on existing installs (self-heals already cover them);
  fresh installs run both SQL files. Existing `config.json` needs
  no edits.

## [2.2.34] - 2026-12-24

### Fixed
- Anti-nuke settings actually reach the enforcer now. The dashboard and
  `guildSettings` stored `antinukeEnabled/Action/Threshold/
  LogChannelId/WhitelistRoles`, but `utils/antinuke.js` and
  `/staff antinuke-setup|status` read/wrote a mis-cased variant of
  those keys, so dashboard config never took effect and command-side
  changes lived only in the 60s settings cache. All readers/writers
  now use the `antinuke*` keys. **Check your anti-nuke settings after
  deploying** — a server that enabled it only from Discord may have
  it off in the database, and vice versa.
- `check-deploy.js` no longer hardcodes stale command counts
  (271/273 vs the actual ~321 flat commands, so it always failed).
  Expected flat/grouped/leaf/context counts are derived from
  `loadFlatCommands`/`buildConsolidated`, and it runs without a real
  token in `config.json`. New `npm run check-deploy` script.

### Added
- `setGuildSettings` warns in the console and ignores any patch key
  that isn't in `DEFAULTS`, instead of caching it for 60s and then
  silently dropping it — the exact failure mode behind the anti-nuke
  casing bug. No existing caller passes unknown keys.

### Deploy notes
- `git pull`, restart bot + dashboard. No `npm run deploy` (no
  command definitions changed), no `npm install`, no database changes.

## [2.2.33] - 2026-12-24

### Security
- Patched npm audit findings: axios 1.21.1 → 1.23.0
  (GHSA-26pv-57r2-4g6r) and mysql2 3.24.6 → 3.27.0 (high:
  auth-plugin downgrade credential leak, zlib decompression-bomb
  DoS, NO_BACKSLASH_ESCAPES SQL injection).
- Removed `express-mysql-session` (unmaintained; pinned a nested
  vulnerable mysql2). Dashboard sessions now use a small store over
  the bot's existing mysql2 pool, same `sessions` table schema, so
  existing logins survive. MemoryStore fallback unchanged.

### Changed
- Safe patch/minor updates: discord.js 14.29.0, canvas 3.2.5,
  @distube/ytdl-core 5.2.3, express-rate-limit 8.7.6,
  node-cron 4.6.1. Declared `prism-media` (was required but
  undeclared). Version floors in package.json raised to installed
  versions; engines now `>=20.9.0`. Helmet stays 8.x (9 needs
  Node ≥22 — server upgrade is separate).

### Deploy notes
- `git pull`, `npm install` (required), restart bot + dashboard.
  No `npm run deploy` needed.

## [2.2.32] - 2026-12-24

### Changed
- Slash commands no longer double their parent name. A grouped child
  named exactly like its parent now lifts its subcommands up:
  `/birthday set|remove|add|list|today|next` (was `/birthday birthday
  …`), `/tempvc limit|lock|unlock|rename|kick|claim` (was `/tempvc
  tempvc …`). Plain children named like the parent got short names:
  `/suggest server`, `/weather current`, `/verify start`, `/steam
  profile`, `/automod view`. Children repeating the parent stem
  without a hyphen were shortened too — `/suggest setup` (was
  suggestions-setup), `/steam link`, `/invite stats|leaderboard|
  reward|role|myrewards`, `/level rewards|channel|set`, `/role
  booster|menu|status|temp|color-remove`, `/emoji steal`,
  `/gameserver status`, `/economy leaderboard`, `/mod log-setup`.
  Subcommands are ordered main-action-first, setup/admin last.
  Help, the docs command reference, dashboard text, and in-bot
  messages now show the new names. Flat command files, feature
  toggles, and permissions are unchanged — only the deployed
  subcommand names moved.

### Deploy notes
- Server needs `git pull`, **`npm run deploy`** (subcommand renames),
  and restart BOTH the bot and the dashboard. No `npm install`, no
  database changes.

## [2.2.31] - 2026-12-24

### Added
- Suggest a feature: ideas for Oracle Raven itself, with voting.
  Logged-in dashboard users (Discord or local account) submit from the
  new **Suggest a feature** page (`/suggest`, linked in the header) —
  title, category, description, and optionally one of their servers;
  when that server has a suggestions channel configured, the idea is
  posted there as a voting embed. In Discord, **`/suggest feature`**
  opens the same form as a modal and posts to the server's suggestions
  channel. Everyone votes with 👍/👎 buttons in Discord or on the
  dashboard list (one vote per user, click again to remove, switch
  anytime; sortable by votes or newest, filterable by status).
  Staff triage on **Staff → Feature Suggestions**: status
  new → reviewed → planned → added, or declined (voting closes on
  added/declined), plus delete — audited like other staff actions,
  and the posted embed updates to match. Submissions are rate-limited
  (5/hour per user). New MySQL tables `feature_suggestions` +
  `feature_suggestion_votes`, self-healed on startup.

### Deploy notes
- Server needs `git pull`, **`npm run deploy`** (new `/suggest feature`
  subcommand), and restart BOTH the bot and the dashboard. No
  `npm install`.

## [2.2.30] - 2026-12-19

### Fixed
- Ticket hardening (error #9577): the three ticket paths that could
  throw uncaught — creating the ticket channel (category + permission
  overwrites incl. the support role), the opening/reopen message send,
  and the Add User permission-overwrite edit — are now caught. The user
  gets a real error reply instead of hanging on "thinking…", and the
  failure is logged to the dashboard error log with context (guild
  ID/name, customId, category ID, support role ID, user ID, stage) so
  the next occurrence is diagnosable. A failed opening message still
  returns the created ticket channel link; a failed reopen announcement
  is reported while the reopen itself proceeds.

### Deploy notes
- Server needs `git pull` and restart BOTH the bot and the dashboard.
  No `npm run deploy` (no command changes) and no `npm install`.

## [2.2.29] - 2026-12-19

### Added
- Owner override: the bot owner can run any slash command in any server.
  The dispatcher grants the owner Administrator `memberPermissions` for
  that interaction, the consolidate router and command/feature toggles
  exempt the owner explicitly, and cooldown/level gates (daily, work,
  rob, open-crate, casino, reputation, prestige, job unlock, DJ mode)
  skip the owner. Discord's own limits still apply — role hierarchy and
  the bot's permissions can still make an action fail gracefully.
- Server blacklist: blacklisted servers are left immediately on join,
  swept on startup and every 60s, and refused commands. Manageable on
  the dashboard Staff → Blacklist page (admin write) and with
  `/owner blacklist-add`, `/owner blacklist-remove`,
  `/owner blacklist-list`.
- User blacklist: blacklisted users get no command responses anywhere
  (same dashboard page and owner commands; the owner cannot be
  blacklisted).
- Guild join/leave log: server name, ID, owner, and member count posted
  to the `botLogChannelId` channel when set.
- `/owner leave-server`: emergency leave by server ID (does not
  blacklist).

### Changed
- Permission-gated parents/standalones no longer deploy
  `default_member_permissions` — Discord was hiding whole commands from
  the owner in servers where he lacks the permission. The router (and
  new runtime gates on /serverbackup, /botidentity, /giveaway,
  /mediathreads) enforces the same permissions; non-privileged members
  now see those commands in the picker and get a "Missing permissions"
  reply instead of not seeing them.
- `/owner eval` output is sanitized: secret-looking config values and
  token-shaped strings are redacted before posting, output truncated.
- `/owner reload` now reloads consolidated subcommands by flat name
  (`ban`) or parent + subcommand (`mod ban`) instead of only top-level
  names.

### Deploy notes
- Server needs `git pull`, restart BOTH the bot and the dashboard, AND
  `npm run deploy` (new /owner subcommands + permission-visibility
  changes). No `npm install`. The blacklist tables self-heal on startup.

## [2.2.28] - 2026-12-17

### Added
- Full embed editor on the dashboard Embeds page: every Embed Creator /
  /embed create send is now tracked and listed (title, channel, message
  ID, date) with Edit / Copy ID / Delete, and any bot message can be
  loaded by channel + message ID and edited in place (content, title,
  description, color, author, footer, thumbnail, image, fields) —
  buttons on the message (e.g. reaction roles) are never touched.
- Embed Creator now shows the message ID after sending.

### Fixed
- Reaction Roles "Edit embed" always failed with "Unknown mapping":
  PATCH /reaction-roles/embed was shadowed by the
  PATCH /reaction-roles/:mappingId route registered before it.
- Built-embed edit failures from Discord are now reported instead of
  being swallowed and shown as success.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy`, no `npm install`. The embeds table self-heals on
  startup.

## [2.2.27] - 2026-12-17

### Added
- Exclusive reaction roles: a mapping marked exclusive swaps instead of
  stacking — picking one removes the member's other exclusive roles on
  the same message (one color at a time), and clicking the current pick
  again clears it. Existing menus are unchanged (default off).
- `/reactionroles-setup` gains `exclusive` and `description` options, so
  a color-picker embed can be posted in one command; `/reactionroles-add`
  gains `exclusive` too.
- Dashboard Reaction Roles page: exclusive checkbox on add + edit, and a
  🎨 exclusive badge in the list.
- `reaction_roles.exclusive` column (self-healing migration on startup).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then
  `npm run deploy` once (new command options). No `npm install`.

## [2.2.26] - 2026-12-17

### Fixed
- Twitch stream checks 400'd every 5 minutes when the stored streamer
  value was a full twitch.tv URL: logins are now normalized to the bare
  username before Helix calls (single + batch).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy`, no `npm install`.

## [2.2.25] - 2026-12-17

### Added
- More /norse: dailysetup (auto-post the Hávamál verse of the day to a
  channel each morning, admin), blots (upcoming blot/pagan holiday
  calendar), kenning, name (generated Norse name with meanings),
  whichgod (5-question button quiz), yggdrasil (Nine Realms map),
  saga (summaries), runeday, and ragnarok (survival simulation game).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then
  `npm run deploy` once (new /norse subcommands). No `npm install`.

## [2.2.24] - 2026-12-17

### Added
- /norse: lore lookup (20 gods, 9 realms, 12 creatures, with
  autocomplete), /norse god, /norse realm, /norse rune (all 24 Elder
  Futhark runes), /norse cast (three-rune past/present/future casting),
  /norse verse and /norse daily (Hávamál), and /norse quiz (button quiz).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then
  `npm run deploy` once (new /norse command). No `npm install`.

## [2.2.23] - 2026-12-17

### Fixed
- Audited the other commands for the same "Unknown interaction" fault:
  /hug, /kiss, /steam, /linksteam, and the facts commands (/cat, /dog,
  /history, /inspace, /iss) now defer before their external API calls.
  revealReply is defer-aware too.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.22] - 2026-12-17

### Fixed
- GIF commands (/slap, /interact, marry, reputation) could fail with
  "Unknown interaction" when the GIF fetch took too long; they now defer
  the reply before fetching, like /catfight.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.21] - 2026-12-17

### Added
- Startup bot logs: on ready, the bot posts shard launching/finishing
  embeds and the application-command reload messages to the single
  channel set as `botLogChannelId` in config.json (unset = nothing
  posted). Every error-level log entry also posts there and pings the
  bot owner (`ownerId`).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.20] - 2026-12-17

### Added
- Draws: /catfight and /hangrygames each have a 10% chance of ending in a
  draw (double KO / final two take each other out). The bot owner still
  always wins instead of drawing.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.19] - 2026-12-17

### Fixed
- /catfight could fail with "Unknown interaction" when the GIF fetch took
  too long; it now defers the reply first.
- Replaced deprecated MessageManager#fetchPinned() with fetchPins() in the
  thread auto-archiver.
- Raised the client's max event listeners so the many feature modules no
  longer trigger MaxListenersExceededWarning on startup.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.18] - 2026-12-16

### Changed
- /catfight and /hangrygames now ping the mentioned players when the game
  starts.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.17] - 2026-12-14

### Fixed
- D&D character table creation failed on MySQL: `int` is a reserved word, so
  the ability-score columns (`str`, `dex`, `con`, `int`, `wis`, `cha`) are
  now backtick-quoted in the CREATE TABLE (migration + sql/schema.sql), the
  character INSERT, and the character UPDATE sets. Other tables checked —
  no other reserved column names.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No
  `npm run deploy` (no slash-command changes), no `npm install`. The
  dnd_characters table self-creates on boot.

## [2.2.16] - 2026-12-14

### Added
- NSFW auto-delete (2.2.16): per-guild guild_settings.nsfw_delete_minutes, default 0 = never delete. Admins (Manage Server) set it with /kinky autodelete <minutes> (0-10080, omit to view current) or the dashboard General settings field. When > 0, /kinky replies delete themselves after that many minutes (in-memory timer; bot restart cancels pending deletions; the slash invocation itself cannot be deleted, only the bot reply).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new /kinky autodelete subcommand). No `npm install`.

## [2.2.15] - 2026-12-14

### Added
- Animations batch 3 — love + facts (2.2.15): marry propose/accept play heart frames with blowkiss/kiss GIFs, decline/divorce broken-heart reveal, reputation give sparkles, profile badge-polish reveal; all /facts commands loading->reveal (drag dance GIF, fact think GIF, cat/dog/history/iss/inspace themed intros). Errors stay ephemeral; public replies unchanged.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.14] - 2026-12-14

### Added
- Animations batch 2 — games (2.2.14): /games hangrygames reveals rounds in animated frames with a survivors progress bar; catfight plays out in chunks with HP bars and a punch GIF; guess-setup/sentence-setup announcements animate in; correct guesses celebrate with confetti edits and close guesses get an auto-deleting warmth-bar hint; hangry leaderboard reveal with GIF. Edit animations capped at 3 edits ~1s apart.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.13] - 2026-12-14

### Added
- Animations batch 1 (2.2.13): shared src/utils/animate.js (nekos.best GIF fetch with text fallback, progress bars, rate-limit-safe edit animation — max 3 edits ~1s apart). /fun roast/pickup/truthordare/nickname/interact, all /evil and /bitchy commands, and /kinky actions now reveal with an animated intro frame and a mapped nekos.best GIF (angry/blowkiss/think/smug/spin/stare/shoot/laugh/salute/lurk/wave/clap). Public replies unchanged.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no slash-command changes), no `npm install`.

## [2.2.12] - 2026-12-14

### Added
- PixxieBot-inspired /bitchy set (2.2.12): shade, read, clapback, sideeye, bye — original sassy content in src/utils/bitchyContent.js (no slurs, no protected-class targeting), public replies.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new/changed slash commands). No `npm install`.

## [2.2.11] - 2026-12-14

### Added
- PixxieBot-inspired /evil set (2.2.11): curse, hex, sacrifice, laugh, plot, minion — original villainous-fun content in src/utils/evilContent.js, public replies.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new/changed slash commands). No `npm install`.

## [2.2.10] - 2026-12-14

### Added
- PixxieBot-inspired /kinky set (2.2.10): spank, whip, tie, tease, striptease, lapdance, deepkiss, bite — playful adult interactions with GIFs (nekos.best suggestive categories, text fallback), hard NSFW-channel-only gate with ephemeral refusal elsewhere, adults-only framing, and consent controls: /kinky optout (out/in/status) backed by a per-server kinky_optouts table; opted-out targets are refused. Original content in src/utils/kinkyContent.js.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new/changed slash commands). No `npm install`.

## [2.2.9] - 2026-12-14

### Added
- PixxieBot-inspired facts and animals (2.2.9). New /facts parent: history (on this day, optional month/day), iss position, inspace astronaut list, drag queen, random fact, cat and dog pictures — all free no-key APIs with graceful errors.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new/changed slash commands). No `npm install`.

## [2.2.8] - 2026-12-14

### Added
- PixxieBot-inspired marriage, reputation, profiles (2.2.8). New /love parent: marry propose/accept/decline/divorce/status/list, reputation give (daily cooldown)/view/leaderboard, and profile with marriage, rep, Hangry/Guess wins and earned badges. New marriages/reputation tables auto-created, per-server.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new/changed slash commands). No `npm install`.

## [2.2.7] - 2026-12-14

### Added
- PixxieBot-inspired party games (2.2.7). New /games parent: hangrygames battle royale with per-server win stats, hangry-leaderboard, guess-setup (Guess The Number channel game with higher/lower reactions and auto-restart), sentence-setup (Make A Sentence one-word turns), and catfight deathbattle. New hangry_stats/guess_games/guess_stats/sentence_games tables auto-created.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new/changed slash commands). No `npm install`.

## [2.2.6] - 2026-12-14

### Added
- PixxieBot-inspired fun commands (2.2.6). New /fun roast, /fun pickup, /fun truthordare, /fun nickname (suggest or apply with Manage Nicknames), and /fun interact with 50+ GIF actions via nekos.best. Original content lists in src/utils/funContent.js; replies public, errors ephemeral.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new/changed slash commands). No `npm install`.

## [2.2.5] - 2026-12-13

### Fixed
- Dashboard rate limit no longer trips under normal use (2.2.5). The general limiter allowed 300 requests per 15 minutes keyed on the connection address — behind Cloudflare that address is a shared edge server, so every visitor through it (plus the error-log watch) shared one bucket and hit "Too many requests" regularly. The ceiling is now 1500 per 15 minutes and static assets (CSS/JS/images/fonts) don't count. Login and setup limiters are unchanged and stay tight.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` and no `npm run deploy` (dashboard-only change, no new commands).

## [2.2.4] - 2026-12-11

### Added
- Per-server Transcripts tab (2.2.4). A server's admins can now view and download their own server's closed-ticket transcripts from the dashboard Transcripts tab (next to Tickets), with search by ticket or user ID, newest first. Before this, transcripts were only on the staff page, so a server admin who isn't dashboard staff had no way to see their closed tickets. The tab only ever lists the server you're managing, and opening a transcript link from another server returns "not found" — no cross-server access. The staff Transcripts page is unchanged and still shows every server.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` and no `npm run deploy` (dashboard-only change, no new commands).

## [2.2.3] - 2026-12-09

### Changed
- The ticket-creation response is now hidden (2.2.3). When someone opens a ticket, the bot's reply ("Ticket created", plus the "already have an open ticket" and "panel gone" replies in the same flow) is only visible to the person who opened it. Claim, close, reopen, and add-user replies inside tickets stay visible to everyone, as set in 2.1.8's carve-out, and the ticket channel's own opening message is unchanged.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` and no `npm run deploy` (no new commands).

## [2.2.2] - 2026-12-08

### Changed
- Warns now log to a file instead of the console (2.2.2). Warn-level entries are appended as plain-text lines to `logs/bot-warnings.log` (same `[timestamp] WARN message` format the console had) instead of printing to the screen session, so the every-5-minutes Twitch stream-check warns stop spamming the console. The file rotates past 5 MB (old content moves to `bot-warnings.log.1`). Errors still print to the console, and warns still land in the dashboard error log, so the Staff Errors page and the error watch are unaffected.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` and no `npm run deploy` (no new commands).

## [2.2.1] - 2026-12-08

### Added
- Reaction-role mapping editing (2.2.1). Each mapping on the dashboard Reaction Roles page now has an **Edit** button — change its channel, message, emoji, or role in place instead of deleting and re-adding, and the buttons on both the old and new messages update.
- Reaction-role embed editing (2.2.1). Each message group on the Reaction Roles page has an **Edit embed** button to change the embed's title, description, and color. The embed is read live from Discord (reaction-role embeds aren't in the Built embeds list), and an embed edit never touches the role buttons.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` and no `npm run deploy` (dashboard-only change, no new commands).

## [2.2.0] - 2026-12-08

### Added
- Dungeons & Dragons commands (2.2.0). New `/dnd` parent command for the table:
  - `/dnd roll` — dice expressions like `2d6+3`, `d20`, `4d8-1`, with advantage/disadvantage on d20 rolls (rolls twice, keeps the higher/lower die).
  - `/dnd check` — ability or skill checks (all six abilities and all 18 skills). With a character sheet it uses your ability modifier and adds your proficiency bonus for skills you're proficient in, and calls out natural 20s and 1s.
  - `/dnd character create/view/edit/delete` — one character sheet per member per server: name, class, level, race, max HP, AC, the six ability scores, and proficient skills.
  - `/dnd hp damage/heal/set` — hit points on your own sheet, clamped to 0..max (damage to 0 gets a "Down!" callout). Admins can pass a member to adjust someone else's HP.
  - `/dnd initiative add/list/remove/clear` — combat tracker per channel; add rolls d20 + your Dexterity modifier or takes a known value, list shows the order highest first, clear is admin-only.
  - `/dnd spell` — live spell lookup from the D&D 5e SRD (level, school, casting time, range, components, duration, classes, description).
  - Rolls, checks, the initiative list, and spell lookups post publicly for the whole table to see; character and HP replies follow the server's ephemeral setting. New `dnd_characters` and `dnd_initiative` tables are created automatically on startup. Wiki D&D guide added.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (new top-level `/dnd` command needs registering). No `npm install` (no dependency changed).

## [2.1.9] - 2026-12-08

### Added
- Admins can add and remove birthdays for other members (2.1.9). In Discord, `/birthday add` (admin only) sets a birthday for any member, and `/birthday remove` with a user given removes that member's birthday; without a user it still removes your own. On the dashboard Birthdays tab, the saved-birthdays list has a Remove button per member and an "Add a birthday" form (Discord user ID, month, day, optional year). Re-added birthdays announce again on the day, and the dashboard checks the user is actually a member of the server before saving. The wiki Birthdays guide was updated, including fixing its command names (they wrongly read `/birthday birthday set` and `/birthday setup`).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once (the new `/birthday add` subcommand and the changed `/birthday remove` options need re-registering). No `npm install` (no dependency changed).

## [2.1.8] - 2026-12-08

### Added
- Ephemeral command replies, per server (2.1.8). Command replies are now only visible to the person who ran the command, which keeps channels quiet. Staff can turn it off in General settings ("Ephemeral command replies", on by default). Things the bot posts to a channel for everyone — announcements, polls, giveaways, game boards people play on — stay public. Ticket commands are the exception: every /ticket reply and ticket button flow (claim, reopen, add/remove user, close, ratings) stays visible to everyone, and the old 1.16.3 wrapper that forced ticket replies ephemeral is gone. The setting is a new `ephemeral_commands` column on `guild_settings`, added automatically on startup for live servers.

### Fixed
- Command embed footers now say Oracle Raven instead of Vikings Hall (2.1.8). The shared embed footer, the ship command, and suggestion embeds all read "Oracle Raven • /utility help" (or "Suggestion #N • Oracle Raven"), and the help embed title is now "🤖 Oracle Raven — Help". The AI chat persona still introduces itself as Vikings Hall Clerk — that is the bot's nickname in Vikings Hall, not a footer, so it was left alone.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` (no dependency changed) and no `npm run deploy` (no new commands).

## [2.1.7] - 2026-12-08

### Added
- Temp VC name templates are editable on the dashboard (2.1.7). The Temp VC settings tab now shows a Name template box per hub, with Save and Default buttons — same validation as the Discord command (the template must include `{name}` or `{username}`), and Default clears it back to `{name}'s Channel`. The 2.1.6 templates were only settable from Discord, so the tab showed no trace of them; the hub list now loads the template with each hub.
- Edit button for temp VC hubs on the dashboard (2.1.7). Each hub row now has an Edit button that opens an editor to change the hub's category and/or hub channel. Changing the category moves the hub channel into it in Discord; changing the hub channel repoints the hub at another voice channel (channels that are already hubs are not offered, and the old channel is deleted if the bot created it). Picking a different hub channel sets the category to that channel's category, and it can be changed back afterwards if the two should differ.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` (no dependency changed) and no `npm run deploy` (no new commands).

## [2.1.6] - 2026-12-08

### Added
- Per-hub temp VC name templates (2.1.6). Each temp VC hub can now have its own name template, set by staff with `/tempvc-setup template`. Templates use `{name}` for the member's display name and `{username}` for their username — at least one of the two is required, so a template can never name every channel the same thing. A hub with no template keeps the current default, `{name}'s Channel`. To set one: `/tempvc-setup template` with the hub channel and the template; run it with no template to see the hub's current one (with a preview rendered with your own name), or with `reset` to clear it back to the default. Existing channels keep their names when a template changes; only new channels use it. The column is added automatically on startup for live servers.
- Edit button for temp voice channels (2.1.6). When a temp channel is created, the bot posts a control message in that channel's chat with an Edit button. Only the channel owner can use it — tapping it opens a popup prefilled with the channel's current name and user limit; submitting renames the channel and sets the limit (0 = unlimited). The wiki's temp VC guide documents both the templates and the Edit button.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, then `npm run deploy` once so the new `/tempvc-setup template` subcommand registers with Discord. No `npm install` (no dependency changed).

## [2.1.5] - 2026-12-08

### Changed
- Refreshing a changelog now replaces the old post instead of leaving two (2.1.5). `/changelog-refresh` and the dashboard re-post button both delete the bot's previous announcement(s) for that version from the changelog channel before posting the new one — matched by the bot's own message carrying that version's announcement title, so other versions and other people's messages are untouched. If the delete fails for any reason, the new post still goes out, and the command's reply says when an old post was removed.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` (no dependency changed) and no `npm run deploy` (no new commands). After the restart, run `/changelog-refresh` in Vikings Hall to delete the old 2.1.4 post and publish the updated one.

## [2.1.4] - 2026-12-08

### Changed
- Report a bug is now as easy to find as Add to Server (2.1.4). On the logged-out home page it was a small muted text link buried under the hero buttons; it is now a proper ghost button in the actions row right next to Add to Server, and the duplicate text link is gone. Logged-in users get the same button under "Your servers" on their home page. The Version page button already matched and is unchanged.
- Privacy and Terms are linked in the header (2.1.4). The header nav now reads Wiki, Version, Privacy, Terms on every page, next to the user menu; the footer links stay as they were.
- The wiki hero no longer tells logged-in users to log in (2.1.4). The "Login with Discord" button was hardcoded on the wiki page, so it showed even to users who were already signed in; it now shows "Your servers" when logged in. The wiki's Add to Server button also uses the bot avatar now, like the home and Version pages.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` (no dependency changed) and no `npm run deploy` (no new commands).

## [2.1.3] - 2026-12-08

### Added
- Privacy Policy and Terms pages (2.1.3). Public `/privacy` and `/terms` pages, linked from the footer on every page. The privacy page names what the bot actually stores and shares, grounded in the code and schema: the Discord intents it requests, the database tables (per-server settings, command logs, levels, warns, tickets and transcripts, suggestions, applications, birthdays, verification and error logs, support reports, dashboard accounts), that snipe data and AI chat history are in-memory only, and the third parties involved (Discord, Twitch, YouTube Data API, Steam Web API, Open-Meteo, OpenAI-compatible API only where a server owner enabled AI chat). No data is sold, there are no ads, and the only cookie is the login session. No fixed retention period is published because none exists in code; privacy requests go to the dashboard Report a bug page since there is no support email or server yet. Terms are governed by Pennsylvania law; the operator is Blairsville Network Solutions, Blairsville, PA.
- Bot status on the landing page (2.1.3). The logged-out home hero now shows a green-dot "Online · vX" line when the bot's health endpoint confirms it is up, using the same server-side health helper the staff overview already uses (1s timeout, never throws). When the bot is unreachable or reports not-online, nothing renders — no wrong status. No gateway ping is shown (the dashboard has no bot client) and no new public endpoint was added.
- A top.gg listing draft (2.1.3). `docs/topgg-listing.md` holds the tagline, short and long descriptions, 10 feature highlights, and links, grounded in the wiki and command catalog. Draft only — nothing was submitted or published. The support-server link is marked TODO until that server exists.

### Fixed
- The dead Inter font link is out of the header (2.1.3). The theme switched to Exo in 2.1.0, but the header still loaded Inter from Google Fonts on every page. The preconnect stays because Exo still loads from there via the CSS import.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` (no dependency changed) and no `npm run deploy` (no new commands). After the restart, the footer should link Privacy and Terms, and the logged-out home page should show the Online indicator when the bot is up.

## [2.1.2] - 2026-12-08

### Fixed
- Server grid buttons line up now (2.1.2). On "Your servers" the Manage buttons sat at different heights because server names wrap to different lengths, and the Add to Server card sat lower still because it has an extra description line. The grid cards are now flex columns with the button pinned to the bottom, so Manage and Add to Server all sit on the same line.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` (no dependency changed) and no `npm run deploy` (no new commands). After the restart, a normal reload of the server list should show every card's button on the same baseline.

## [2.1.1] - 2026-12-08

### Fixed
- Stylesheets are cache-busted now (2.1.1). After the 2.1.0 deploy the dashboard kept showing the old blurple/glass theme and the old transcripts table widths, even after a hard refresh — the browser held the old `style.css` because it is served with `Cache-Control: public, max-age=14400` (4 hours). The server was already serving the new stylesheet; the browser just never re-fetched it. `/style.css` and `/support.css` now load with the package version as a query string (`/style.css?v=2.1.1`, same pattern as the dashboard scripts since 2.0.8), so every release gets fresh stylesheet URLs. A normal reload is enough after this deploy.
- The transcripts Download button clipping reported after 2.1.0 was the same stale-stylesheet issue, not a width miscalculation: the 2.1.0 widths were correct but never loaded in the browser. With the versioned stylesheet URL they load on a plain reload.

### Changed
- Header cleanup (2.1.1). The "Add to Server" button is gone from the header (the server-list tile is still the way to add the bot). Logout moved into a hover menu on the user profile — hover (or tap/focus) your avatar and name and Logout drops down underneath — and the Staff link moved in there with it, so staff see Staff + Logout in the same menu. The header brand is now the bot's actual profile picture next to "Oracle Raven" (the 🤖 emoji is gone, and so is the word "Dashboard" from the header). The Staff Area sidebar picture is the bot's profile picture too, instead of the generic icon.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm install` (no dependency changed) and no `npm run deploy` (no new commands). After the restart, a normal reload should show the purple store theme, the full Download button with no sideways scrolling, and the new header (bot avatar, no Add to Server button, Logout/Staff under the profile menu).

## [2.1.0] - 2026-12-08

### Added
- The dashboard is now Oracle Raven, not Vikings Hall (2.1.0). The wiki was already rewritten for public hosting; the dashboard itself now matches: the header, footer, home page, version page, and setup wizard all say Oracle Raven Dashboard, and the footer carries "© 2026 Blairsville Network Solutions. All rights reserved." with the year rendering dynamically. Dynamic guild names (sidebar server names, server cards), routes, URLs, the domain, and the bot's Discord username are untouched — only hardcoded branding changed.
- The dashboard now looks like the BNS store (2.1.0). The theme was rebuilt from the store's live CSS: Exo font (loaded via CSS import), near-black `#0f0f0f` background, flat `#25272d` panels instead of translucent glass, primary purple `#a36ad8`, secondary blue `#5b7dd2`, accent bright blue `#0171d1`, white text, and the store's success/danger/warning/info colors. Buttons, badges, toggles, focus rings, and links all follow the new palette. Layout and component shapes are unchanged — this is a re-theme, not a redesign. Discord-preview colors and platform brand badges (Twitch, YouTube, etc.) were deliberately left alone.
- Bug reports from regular users (2.1.0). A "Report a bug" form at `/support` (linked from the footer on every page, the version page, and the home hero) asks where it happened, what went wrong, and steps to reproduce; logged-in users report as their Discord username, logged-out users can leave a name and contact. Reports save to a new `support_reports` table (created automatically on dashboard start, plus `sql/schema.sql` for fresh installs) and staff review them at `/staff/support` with open / in progress / resolved statuses. A Discord webhook can also receive each report as an embed (`dashboard.supportWebhookUrl` in `config.json`, optional and empty by default — paste a webhook URL there once the support server exists). The bot also DMs dashboard staff who have a linked Discord account about each new report; staff with local-only dashboard accounts carry no Discord ID and can't be DM'd. A failed webhook post or DM is logged and never fails the submission.
- The Version page reads like a product page now (2.1.0). The hero is "What's new in Oracle Raven" in plain language, the current version gets a "Latest" highlight card at the top with older versions below, and the "Dashboard process started" stale-process line is staff-only. Entries still render from `CHANGELOG.md` and the version still comes from `package.json` — no changelog history was rewritten.
- Add to Server looks like a server now (2.1.0). The logged-in "Your servers" grid ends with an "Add Oracle Raven" card in the same style as the guild tiles, with the bot's round avatar, linking to `/invite`. The logged-out hero and version-page buttons show the bot's small round avatar next to the text instead of the ➕ emoji. The avatar is resolved live from Discord (cached one hour) with the local Oracle Raven logo as fallback; no avatar hash is hardcoded.
- The wiki is written for public hosting now (2.1.0). Getting started is four steps: add the bot, run `/utility setup`, set up the features you want, start using it. The self-hosting material (setup wizard, tokens, database, API keys, backups) moved to a single short optional guide at the bottom. 22 guides were rewritten in plain language with self-host and staff internals scrubbed (no MySQL table names, no `config.json`, no FFmpeg), the duplicate "Temporary voice channels" guide was merged, and the FAQ gained "Do I need to host Oracle Raven myself?" The wiki is rebranded "Oracle Raven Wiki" and the command reference is still generated live, untouched.
- Mobile support gaps closed (2.1.0). Responsive breakpoints already existed since 1.16.18; this release audited phone widths and fixed what was actually broken: wide tables now scroll inside their panel up to tablet widths, long IDs/URLs wrap sooner, the iOS fixed-background glitch is fixed, and at phone widths the header wraps and hero buttons go full-width and stack. Desktop styles are unchanged.

### Fixed
- Staff Transcripts table fits the screen now (2.1.0). 2.0.9's column widths (fixed 64+150+170 = 384px plus 60% flexible) summed past the table width at every desktop size, so the table still overflowed its card by ~100px and every Download button was clipped to "Downloa" at a 1398px viewport — 2.0.9 had assumed a 1240px content width, but the real width is ~710px there (1080px main column less 250px sidebar, 24px gap and 48px content padding) and ~690px around a 1024px viewport. New widths — fixed 56+160+154 = 370px, flexible 14+16+15 = 45% — total 681px at 690px, 690px at 710px and 762px at 870px, so the full Download button shows with no horizontal scrolling at normal desktop widths. The "Closed at" header also wrapped onto two lines; headers are `white-space:nowrap` now.
- Transcripts View and Download buttons are colored and match the dashboard's button language (2.1.0). They were muted dark-grey ghost buttons with barely any hover state, while Search was solid purple. View is now the standard blurple button and Download is the existing green button (`.btn.green`, already used elsewhere on the dashboard), both small size, with the dashboard's standard hover lift + shadow and focus ring; Search stays purple. The filter form also moved off its inline style onto a `.transcripts-filters` class matching `.errors-filters`, so the page matches the rest of the dashboard.
- Downloaded transcripts are named after the user now (2.1.0). The file used to save as the on-disk `guild-user-timestamp.html` (e.g. `1571439343976058970-1579006658971959306-1796552751257.html`). It now downloads as `Name-ticket-7.html` (e.g. `DemonJoker777-ticket-7.html`), using the ticket opener's resolved display name from the same guild-aware resolver the table uses, sanitized for filesystem safety (characters illegal in filenames stripped, whitespace collapsed, capped at 32 characters) with the ticket number keeping files distinct. An unresolvable name falls back to the numeric user ID; a ticket with no ticket number falls back to `Name-transcript-<id>.html`. The on-disk filename is unchanged — only the download name changed. The View page is unchanged.
- The Staff Area sidebar is a collapsible dropdown now, like the server settings sidebar (2.1.0). The twelve staff sections were a long static link list; the sidebar now has a "Staff section" `<select>` picker (same pattern as the server settings `module-picker`: JS navigates to the chosen section on change, `<noscript>` renders the plain links), with "← Back to servers" kept as a link underneath. The picker shows the current section selected, including Errors on the error-detail page.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard + `npm run deploy`. No `npm install` (no dependency changed). The `support_reports` table creates itself on the next dashboard start; no manual migration needed. After the restart, the dashboard should show the Oracle Raven branding and the store's purple/blue theme, the Transcripts tab should show the full Download button with no sideways scrolling and downloads saving as `Name-ticket-N.html`, the wiki should read as public-hosting docs, and `/support` should accept bug reports. To enable the support webhook later, paste a Discord webhook URL into `config.json` as `dashboard.supportWebhookUrl`. Note: `staff.js` now loads with `?v=<version>` like the other dashboard scripts, so the sidebar picker navigation takes effect on a plain reload. Older downloaded transcript files keep their old numeric names — only new downloads use the new name.

## [2.0.9] - 2026-12-08

### Fixed
- Staff Transcripts page reads like a finished page now (2.0.9). The User column showed raw Discord mentions (`<@1204261888549064738>`) and Closed by showed the double-escaped form (`&lt;@...&gt;` with the entities visible) — the template wrote the `<@>` syntax itself, and the Closed by cell built that syntax inside a `<%= %>` output so EJS escaped the `&` a second time. Both columns now show the person's name as "Name (id)" using the same guild-aware resolver the staff list and birthdays tabs already use (server nickname first, then global name, then username); an ID the bot can't resolve falls back to the plain numeric ID, and a failed lookup never breaks the page. Closed at showed the full raw `Date.toString()` ("Tue Dec 08 2026 15:23:21 GMT+0000 (Coordinated Universal Time)"), wrapping to ~7 lines per row — it now renders a short viewer-local date/time ("Dec 8, 2026, 10:23 AM") via `timestamp-md.js`, with a compact UTC fallback in the HTML if the script doesn't run. Server showed the bare numeric guild ID; it now shows the guild name (unknown guilds fall back to the plain ID). Ticket #4 was listed twice and rows weren't sequential: the list now dedupes by ticket per server (newest close first) and sorts by closed date. The table was wider than the viewport at ~1400px, pushing View/Download off-screen behind a horizontal scrollbar — it now uses the same fixed-layout `.table-scroll` treatment as the errors and streams tables, with long names ellipsized and the full label in a tooltip. The page also shows a result count ("8 transcripts").
- The Closed at column was also showing the wrong dates, not just long ones (2.0.9). `indexTranscript` used `INSERT ... ON DUPLICATE KEY UPDATE closed_at = CURRENT_TIMESTAMP`, and the list page backfills the index on every load — so every load reset every row's `closed_at` to that moment (seven of the eight live rows shared one identical timestamp) and the closed-date sort was meaningless. Re-indexing is now `INSERT IGNORE`: an already-indexed file is a no-op and the original close time is preserved.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard + `npm run deploy`. No `npm install` (no dependency changed). After the restart, the Transcripts tab should show names, short local dates, server names, no duplicate tickets, and a table that fits the screen. Note: rows indexed before this deploy keep whatever `closed_at` the old backfill last wrote — their dates correct themselves only if the row is re-indexed (new transcript file), so older rows may still show a backfill-time date until then; new closes record the real close time.

## [2.0.8] - 2026-12-07

### Fixed
- Dashboard Polls timestamps render on a plain reload now (2.0.8). 2.0.6's self-running converter was correct, but the browser kept executing the cached 2.0.5 scripts: Cloudflare and browsers cache `/js/*` for 4 hours, and a new tab reuses cached scripts, so the new code never ran even though the server was on 2.0.7 and the page HTML was fresh. The settings page's scripts now carry the package version as a query string (`/js/timestamp-md.js?v=2.0.8`, same for `settings.js` and `embed-creator.js`), so every release gets fresh script URLs and the browser must fetch the current files. A normal reload is enough after this deploy — no hard refresh or cache clear needed.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no new commands) and no `npm install` (no dependency changed). After the restart, a normal reload of the Polls tab should show real times instead of `<t:...>`.

## [2.0.7] - 2026-12-07

### Fixed
- Per-server bot avatar survives restarts now (2.0.7). The startup reapply called `me.setAvatar(...)`, but `GuildMember` has no `setAvatar` in discord.js 14 — that method exists only on `ClientUser` (the global avatar) — so every restart logged `[botidentity] <guild>: avatar reapply failed: me.setAvatar is not a function` and the server's custom avatar silently fell back to the global one. The reapply (and the avatar reset) now set the picture with the same `PATCH /guilds/{id}/members/@me` REST call the dashboard upload already uses, via a shared `setGuildAvatar` helper in `botIdentity.js` (PNG/JPG/GIF data URI, `null` to clear). The dashboard upload path was already correct and is unchanged.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no new commands) and no `npm install` (no dependency changed). After the restart, the startup log should no longer show the `me.setAvatar is not a function` line, and Vikings Hall should keep its custom avatar.

## [2.0.6] - 2026-12-07

### Fixed
- Dashboard Polls timestamps actually render now (2.0.6). 2.0.5 shipped the converter but only the settings page's init called it — a stale cached `settings.js` (or an init that bailed early) left the raw `<t:...>` text in place with no error. `timestamp-md.js` now renders on its own when it loads, so the conversion no longer depends on the settings init path; the call in `settings.js` stays as harmless duplication (rendering is idempotent — a second run finds no `<t:...>` left to convert).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no new commands) and no `npm install` (no dependency changed). After deploying, reload the Polls tab in the browser — a tab opened before the deploy can keep showing the old page.

## [2.0.5] - 2026-12-07

### Added
- Dashboard Polls tab renders Discord timestamp markdown as real times (2.0.5). Timestamp polls (options pasted from timestamp-generator tools) store options as raw `<t:1765413600:F>` markdown — Discord renders that natively in the embed, but the dashboard showed the literal `<t:...>` text. Poll questions and options on the dashboard Polls tab now convert every `<t:unix[:format]>` to the matching readable time, using the same format codes Discord uses (t short time, T long time, d short date, D long date, f short date/time, F long date/time, R relative like "in 2 hours"; no suffix defaults to f). Rendering happens in the browser, so each viewer sees their own local timezone — the per-viewer timezone problem that blocked doing this on Discord button labels (plain text, one label for everyone) does not apply here. Conversion runs on text content only, so no markup can be injected through an option, and text without timestamps is untouched.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no new commands) and no `npm install` (no dependency changed).

## [2.0.4] - 2026-12-06

### Fixed
- Changelog poster backfills missed versions (2.0.4). Deploying 2.0.2 and 2.0.3 together in one restart only posted the 2.0.3 announcement — the startup poster only ever posted the current version once, so every version in between was silently skipped, and once the watermark was 2.0.3 the skipped 2.0.2 could never post. On startup, when the running version is ahead of a guild's last posted version, the bot now posts one announcement per missed version, oldest to newest (each via the shared embed builder with the versions-history link button), then the current version. A version with no changelog entry is skipped, and a guild that never posted still only gets the current version, never the whole history. Each post records its own version as it goes, so a failure mid-sequence leaves the watermark at the last version actually posted and the next startup retries the rest.
- `/changelog-refresh` takes an optional version (2.0.4). `/changelog-refresh version:2.0.2` posts that version's changelog entry to the guild's configured channel — the way to post the already-skipped 2.0.2 entry now. An unknown version replies ephemerally with an error and posts nothing. With no version given, the current behavior (current version) is unchanged, and the dashboard "Re-post changelog" button is unchanged (current version only). Re-posting an old version never moves the watermark backwards, so the next startup does not re-post the newer version.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, **plus `npm run deploy`** (`/changelog-refresh` gained an option). No `npm install` (no dependency changed). After the restarts, run `/changelog-refresh` with version 2.0.2 and confirm the 2.0.2 entry posts to the changelog channel.

## [2.0.3] - 2026-12-06

### Added
- Changelog refresh (2.0.3). If the changelog text is edited after a version's announcement already posted, there is now a way to push the updated text to Discord: a "Re-post changelog" button on the dashboard Log Channels tab, next to the "Changelog channel" picker, and a new standalone slash command `/changelog-refresh`. Both re-post the running version's changelog embed to the guild's configured channel, parsing the entry fresh from CHANGELOG.md at call time so an edited entry posts its new text, and both record the posted version afterwards. With no channel configured, the button shows an error and the command replies ephemerally that no channel is set — nothing is posted either way. The dashboard button is staff-gated like the other log-channels routes (guild member with Manage Server), and the command is restricted to members with Manage Server (which includes Administrators), with an ephemeral denial for anyone else. The announcement embed now also carries a clickable "View version history" link button to the dashboard /version page, on every changelog post (startup, refresh, and dashboard re-post) — the footer's text mention of the /version page stays as-is. The command is standalone top-level from a new `src/commands/changelog/` folder (`changelog: null` in the consolidation map) because `/tools` is at Discord's 25-subcommand cap; top-level commands go 41 → 42, and the deploy-count guard in `check-deploy.js` goes flat 272 → 273, leaf 270 → 271.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, **plus `npm run deploy`** (one new command: `/changelog-refresh`). No `npm install` (no dependency changed). After the restarts, run `/changelog-refresh` and confirm the updated embed posts with the link button, and click the dashboard "Re-post changelog" button to confirm it re-posts.

## [2.0.2] - 2026-12-06

### Fixed
- Poll refresh re-evaluates the poll kind (2.0.2). A poll created before 2.0.1 was stored as a button poll even when its options use Discord timestamp markdown, and `/poll-refresh` only re-rendered the stored kind — it never re-checked, so refreshing a pre-2.0.1 timestamp poll left it on buttons. Refresh now re-evaluates the kind from the poll's current stored options with the same detection rule as `/poll` before rendering: a button poll with timestamps switches to a reaction poll (buttons removed, number-emoji setup reactions added, stored flag updated), and a reaction poll with no timestamps switches to a button poll (reactions removed, buttons attached). `/poll-edit` now routes its kind computation through the same shared rule (it already re-evaluated from the final options in 2.0.1 — this just makes it one code path), and `/poll` itself does too. Votes are keyed by option index, so they survive a kind switch untouched. Ended polls never switch kinds — they re-render only, and are never re-armed with reactions.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard. No `npm run deploy` (no command definitions changed) and no `npm install`.

## [2.0.1] - 2026-12-06

### Added
- Timestamp polls vote by reactions (2.0.1). Button labels are plain text and can't render Discord timestamp markdown (`<t:UNIX>` / `<t:UNIX:STYLE>`, from timestamp-generator tools), so a poll whose options use timestamps would have shown the raw `<t:...>` code on its buttons. `/poll` now detects timestamp markdown in the options before posting: if any option contains one, the poll is created as a reaction poll (setup number-emoji reactions, `buttons=0`, the embed footer reads "React to vote"); all other polls keep buttons (`buttons=1`) exactly as in 1.17.1. The embed renders timestamps natively either way, and `/poll-end` and `/poll-results` work unchanged for both kinds. No database change — the `polls.buttons` flag from 1.17.1 is reused.
- `/poll-refresh` and `/poll-edit` (2.0.1, standalone top-level commands). `/poll-refresh` re-renders a poll message from the stored database row — the embed with the current tally, plus the current buttons (fresh counts) for button polls, or the reactions for reaction polls — fixing a stale or out-of-sync display. `/poll-edit` changes a poll's question and/or option texts (matched by position — option 1 replaces option 1; a brand-new option can be appended at the end while the poll has fewer than 5, and the list can never shrink or exceed 5). Only the fields provided change; votes are keyed by option index, so renaming options keeps existing votes valid and votes are never cleared by an edit. If the edit changes whether any option contains timestamp markdown, the poll kind is re-evaluated with the same detection rule as `/poll`: a button poll that gains a timestamp becomes a reaction poll (buttons removed, number reactions added), and a reaction poll that loses all timestamps becomes a button poll (reactions removed, buttons attached). Both commands are usable only by the poll creator or a member with Manage Messages (anyone else gets an ephemeral denial), reply ephemerally, and refuse to edit an ended poll. They are standalone top-level commands because `/tools` is already at Discord's 25-subcommand cap (see Changed).
- Shared poll re-render (2.0.1). `renderPollMessage` in `src/utils/polls.js` re-renders a poll message from the stored row (embed + buttons, or embed + reactions for live reaction polls, re-adding any missing setup reactions and removing the bot's own leftover number reactions after a button-poll switch); `/poll-refresh` and `/poll-edit` use it, while the vote path keeps using `refreshPollMessage`, which never touches reactions.

### Changed
- The `/tools` parent is at Discord's 25-subcommand cap, so the two new poll commands are standalone top-level commands (`/poll-refresh`, `/poll-edit`) from a new `src/commands/polls/` folder (`polls: null` in the consolidation map) instead of subcommands under `/tools`. Top-level commands go 39 → 41; the deploy-count guard in `check-deploy.js` goes flat 270 → 272, leaf 268 → 270.

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, **plus `npm run deploy`** (two new commands: `/poll-refresh`, `/poll-edit`). No `npm install` (no dependency changed). After the restarts, start a test poll with a `<t:...>` option and confirm it reacts instead of showing buttons and that voting by reaction counts; then run `/poll-refresh` on it and edit an option with `/poll-edit` to confirm the re-render and the kind switch.

## [2.0.0] - 2026-12-06

### Added
- Changelog announcements (2.0.0). The bot now posts a short version of the changelog in a channel the server admin sets up: a per-guild dashboard setting (📋 Log Channels tab, "Changelog channel") picks the channel, and on startup, if the running version differs from the last version posted for that guild, the bot posts a short embed summarizing that version's changelog entry — a few lines of the key changes, not the full text — and records the posted version so it posts once per version per guild. Nothing is posted when no channel is configured. (See `src/utils/changelogPoster.js` and the `changelog_channel_id` / `last_changelog_version` guild settings.)
- Startup sweep for work lost to a restart (2.0.0, L-06). Polls whose end time passed, closed ticket channels older than 60 seconds, expired trades, and orphaned `forming` heists (whose buy-ins are refunded) are now resolved on startup instead of being forgotten when the process restarts — the poll auto-end, ticket deletion, trade expiry, and heist finish timers were plain in-memory `setTimeout`s before.

### Fixed
- Backup integrity (2.0.0, C-01, M-18). Two database backups running in the same minute used to write to the same minute-granularity filename and corrupt each other while both reported success. Filenames are now `YYYY-MM-DD-HHmmss-<random>.sql.gz` (seconds + random suffix) with an in-process in-flight flag and a pid lockfile, so a concurrent run fails loudly ("already running") instead of sharing a file, and success is only logged after `gzip -t` passes. A failed backup also unlinks its partial `.sql.gz` instead of leaving a file that looks like a real backup.
- The JSON double-parse cluster (2.0.0, H-01). The poll-votes bug from 1.17.0 was not a one-off: mysql2 returns JSON columns already parsed, and about 20 other read sites called bare `JSON.parse()` on them, which threw into a silent empty fallback — so automod exempt roles/channels never exempted anyone (and a partial save permanently deleted the saved lists), level-up role rewards were never granted, lottery draws could never pay a winner (and a second ticket buy charged the user but created no ticket), crates could never be opened, application forms showed no questions and no answers, built-embed edits loaded blank and saving wiped the embed, `/serverstatus` and the game-server widgets threw outright, daily-trivia answers always errored, Wordle games never accumulated guesses, playlists always showed empty, sticky roles were never restored on rejoin, and `/error` silently omitted its Context section. One shared helper (`src/utils/jsonColumns.js`: `parseJsonArray` / `parseJsonObject` / `parseJsonColumn` — already-parsed value used as-is, JSON string parsed, anything else falls back) is now used at every site, including the scheduled-message and playlist embeds in the dashboard.
- Money, XP, and games are now atomic (2.0.0, H-06, H-07, H-08, H-20, H-21, H-22, M-06, M-08, M-29, M-30, M-32, M-33, M-37, L-07, L-23, L-26, L-29, L-30, L-31). `/pay` is one transaction with `SELECT ... FOR UPDATE` on both rows, so concurrent pays can no longer overdraw and a failure between the two legs can no longer lose coins. Heist buy-ins are taken only after the heist row is inserted and the join message posted (and orphaned `forming` heists are refunded on startup). Quest rewards pay only when the claim INSERT affects 1 row. `/daily`, `/work`, robbing, casino bets, and bank moves use guarded single-statement updates with `affectedRows` checks. `addCoins` now reports whether the debit actually landed, and shop/job/XP-shop purchases abort or refund when the debit or the grant fails; unchecked `insertId` reads now reply "Database unavailable" instead of crashing or reporting phantom success. Giveaways claim the end atomically (no more double winner announcements/DMs), double-click entry now replies "Already entered", and rerolls exclude previous winners (recorded in a new `giveaway_winners` table). Daily-trivia's first-correct race pays exactly one winner. Counting, leveling XP, and voice XP are conditional/atomic writes, so concurrent messages can no longer lose XP or beat the cooldown. Confession approve/deny claims atomically and rolls the status back to `pending` if posting fails. Vanity-URL invite attribution actually fires now (the cached count is snapshotted before the refresh). Invite rewards claim-then-pay, so a failed credit is retried instead of marked granted. Application accept/deny claims with `WHERE status = 'pending'`. Blackjack can no longer pay a win twice (the hand is marked over before any payout). `/voicetime` uses the same per-guild XP rate the award pays, and zero-minute voice sessions are no longer stored. The giveaway embed only promises the Nitro bonus when a booster role is actually configured. Simultaneous-join invite attribution is documented as a known limitation of use-count diffing (no clean fix exists with this API).
- Trade and blackjack buttons work again (2.0.0, H-04). Both handlers were registered under event names discord.js never emits (`tradeInteraction` / `blackjackInteraction`), so every click showed "This interaction failed" and no swap or card was ever processed. Both now listen on `Events.InteractionCreate`, and a failed second trade confirm can no longer overwrite a just-completed trade with `cancelled`.
- Ticket ratings save now (2.0.0, H-05). The rating buttons live in a DM where `guildId` is null, so the INSERT violated the `NOT NULL` column and was swallowed twice while the user still saw "Thanks for rating!". The guild is now resolved from the `tickets` table by ticket id, and the clicker is verified as the ticket's creator.
- Dashboard auth hardening (2.0.0, H-15, H-16, H-17, H-19, M-15, M-16, M-17, M-19, L-03, L-10, L-11, L-12, L-13, L-14). The setup-wizard "local request" check trusted the spoofable `Host` header and `X-Forwarded-For` — sending `Host: localhost` opened the whole first-run wizard (including writing `config.json`) with no token; it now trusts only `req.socket.remoteAddress`. Discord OAuth login now sends a random `state` (verified single-use in `/callback`) and regenerates the session, matching the local-login path. State-changing dashboard routes now require a CSRF token (header or `_csrf` field, on all 84 non-GET forms), the session cookie has explicit `sameSite: 'lax'`, and CSP is re-enabled with a per-request nonce. Rate limiting and the login lockout key off the TCP peer address, never `req.ip`, with tight per-route limiters on login (10/15 min) and setup (20/15 min). Backup downloads are owner-only and audited (see Changed). Error-log purge-all and replace-mode server restores are owner-only; plain restores now check Manage Guild in the backup's guild. Logout is POST-only. Invalid settings values are now reported (400 naming the rejected fields) instead of silently dropped with a success toast, and the settings setters report `saved: false` when the DB write fails. Translate settings no longer wipe the watched-channel list (multi-select via `getAll`, list preserved when no explicit list is supplied). The global ticket ping-roles multi-select no longer collapses to the last role (dedicated `getAll` handler — the 1.16.21 bug, caught before deploy). Anti-nuke settings validate channel/role ids, a non-numeric `?shard=` filter is ignored instead of returning an empty list, and `serverStatsEnabled` no longer coerces the string `"false"` to `true`. Note: the login lockout is still process-local (a restart clears it) — socket-address keying plus the per-route limiter is the mitigation; persisting lockouts is a follow-up.
- Antinuke and moderation safety (2.0.0, H-09, H-10, H-11, H-12, M-21, M-22, M-26, L-15, L-16, L-17, L-18, L-21, L-22). The antinuke executor lookup no longer falls back to the freshest audit entry regardless of target, so an innocent admin/mod can no longer be blamed for someone else's deletions. Routine moderation (bans/kicks by someone holding `BanMembers`/`KickMembers`) is never counted toward the raid threshold, and administrators count toward a much higher threshold (3×, minimum 15); `/antinuke-setup` warns when anti-nuke is on with no roles whitelisted. `/ban`, `/kick`, `/timeout`, and the warn-threshold auto-actions now enforce the invoker's role hierarchy (the tempban check), not just the bot's. Verification no longer reports success and logs `granted` when the role add actually failed. Bulk deletes are now logged (new `MessageBulkDelete` handler: channel, count, message IDs, deleter, honest note that content is unavailable for uncached messages). Automod content rules (banned words, invites, links, caps) now act once per user per 60 s per rule like spam does, instead of warning on every message; automod settings and filter rules are cached with a 60 s TTL instead of 2–3 uncached DB queries per message. The warn threshold fires exactly once (on the count, not on every warn past it), and `/warn add` now refuses self/owner/higher-role targets. `/timeout` refuses self-timeout. Verification challenges are keyed by guild+user (no more cross-guild collision) and the captcha submit checks that verification is still enabled. Tempban expiry marks the row done when the guild is permanently gone (instead of warning forever) and duplicate active tempbans are blocked by a unique key. `/clear` now skips pinned/old messages like `/purge` and writes a `purge_logs` row. `/setlevel` rejects negative levels/XP and reports a failed write honestly. Slowmode schedules are documented as following the host's local time (no per-guild timezone exists).
- Tickets and modmail (2.0.0, M-07, M-10, M-23, M-24, M-25, L-04, L-05, L-08, L-19). Double-closing a ticket is now a no-op (conditional close claim, `alreadyClosed` reply) instead of re-sending the transcript, log message, DM, and rating prompt and re-arming the deletion timer; the close modal re-checks permission and ticket state. A failed transcript no longer deletes the channel — generation is retried once, and on continued failure the channel is kept and the failure is surfaced. `/snipe` and `/editsnipe` redact tokens/secrets and reply ephemerally. Modmail relays only messages from support-role members or admins (plus a staff-only `!note` affordance that is logged but never relayed), and attachment-only messages are forwarded in both directions instead of silently dropped. Transcript subtitles show the opener again (`user_id`, was `userId`). One open ticket per user per guild (see Changed). The Claim button is staff/admin only, like `/ticket-claim`, and cannot steal an already-claimed ticket. Two simultaneous DMs open one modmail thread instead of two.
- Scheduler, error logger, and startup reliability (2.0.0, H-02, H-03, H-13, H-23, M-01, M-02, M-04, M-05, M-09, M-20, M-27, M-28, M-31, M-34, M-35, M-36, M-38, L-01, L-02, L-06, L-24, L-25, L-27, L-32, L-33, L-34, L-35, L-36). Scheduled messages and reminders are marked sent only on real delivery (failures increment `attempts`, record `last_error`, dead-letter after 5, and are logged); the scheduler claims rows atomically so a second shard can never double-send. Failed `error_logs` inserts now land in the retry queue and backfill instead of being silently dropped, and the DB failure warning re-fires hourly instead of once per process lifetime (health endpoint exposes DB error counters). Audit-log reads are coalesced per guild+type (3 s cache), self-deletes skip the pointless retry, 429s honour `retry_after`, and log posts go out as "unknown" and are edited when the actor resolves. Every event listener runs inside try/catch with a best-effort reply (the mechanism behind error-log rows #222/#262 "Unknown interaction"), and the ticket/heist/blackjack handlers acknowledge first / swallow stale-interaction errors. Consolidated commands are no longer DM-usable (`dm_permission: false`) and the router replies "Server only" in DMs; five standalone guild-only commands got `setDMPermission(false)` too. Each startup starter runs in its own try/catch so one failing subsystem cannot block the rest, invalid `backups.time` values are rejected with a warning, and `db.initDatabase()` is awaited before login. Birthday announcements continue past a bad row, and birthday-role cleanup catches up missed days. The General-tab log channel now mirrors to master as well as moderation (matching the seed), and an empty per-type log channel means "use master". Music joins share one in-flight promise per guild (two simultaneous `/play`s can no longer kill each other), `/247 enable` awaits the join and reports the real outcome, `/nowplaying` freezes while paused, the idle-destroy timer can no longer kill a brand-new queue, and `/playlist load` requires the DJ role. TempVC fetches the channel on cache miss, deletes the channel when the move or the row insert fails, sweeps empty tracked channels, grants the owner `Connect` on lock, and removes the old owner's overwrite on claim. Re-engagement only logs members who were actually reached. The status-role sweep skips members with no presence instead of stripping their roles. The stream checker has 10 s fetch timeouts, a poll in-flight guard, batched Twitch lookups, and an atomic live-transition claim (no more double announcements); on-demand `/stream-check` bypasses the 4-minute cache. Level reminders have a unique key (no more duplicate DMs). Scheduled-event reminders are flagged only after the sends succeed. Welcome-card avatar fetches time out after 5 s. Deploy diagnostics name the actually-failing command instead of element `[0]`.
- Server backup and restore (2.0.0, H-14, M-12, L-09). Restores now actually apply the backed-up settings (whitelisted to known keys) instead of silently restoring only roles and channels. Snapshots store role ids, so channel overwrites remap to recreated roles instead of keeping stale ids, and restore matches roles/channels by id first (name only when unique on both sides).

### Changed
- Database backup downloads (`/staff/backups/download/:filename`, `/staff/serverbackups/download/:backupId`) are now owner-only and audited — previously any staff member, including a read-only local Viewer, could download the full database (including local-account password hashes).
- Error-log purge-all and replace-mode server restores are now owner-only; plain restores require Manage Guild in the backup's guild.
- Invalid settings saves now return 400 naming the rejected fields instead of silently dropping them with a success toast.
- One open ticket per user per guild — opening a second ticket is refused with a pointer to the existing one.
- Uncaught exceptions and unhandled rejections now log and exit the process (`process.exit(1)`) so the ShardingManager respawns a clean shard, instead of leaving the process limping on half-dead. The dashboard refuses to start with the fallback session secret `dev-only-change-me` once setup is complete (the first-run wizard is exempt — it generates the secret).
- The General-tab log channel is the master log channel's legacy source: changing it now moves master (and moderation). Per-type control belongs on the Log Channels page.
- Command definitions changed: `/setlevel` options now have `setMinValue(0)`, consolidated parents and five standalone guild-only commands are no longer DM-usable. Server needs `npm run deploy` after pull + restart (see below).

### Deploy notes
- Server needs `git pull` + restart BOTH the bot and the dashboard, **plus `npm run deploy`** (command definitions changed: `/setlevel` min values, `dm_permission: false` on consolidated parents and guild-only standalone commands). No `npm install` (no dependency changed).
- **Before deploying, check the live `config.json` has a `dashboard.sessionSecret` set** — with the M-03 fix the dashboard refuses to start (after setup is complete) when the secret is the `dev-only-change-me` fallback. If it is missing, set a long random string (or re-run the setup wizard, which generates one) before restarting the dashboard.
- **After deploying:** the startup self-heal adds the new columns/tables (`giveaway_winners`, `temp_bans.active_key` + unique key, `level_reminders` unique key, `message_logs.action` gaining `bulk_deleted`, `heists.status` gaining `refunded`, `changelog_channel_id` / `last_changelog_version` settings) — watch the startup log for the `[db] Migration:` lines. If the live `temp_bans` table already holds duplicate active rows, or `level_reminders` holds duplicates, the unique-key ALTER warns and skips (the code-level guards still apply). Test: save 3 ticket ping roles and confirm all 3 persist; answer daily trivia and check a single payout; vote on a poll by reaction and by button; open a ticket, close it twice, and confirm the second close is a no-op; set a changelog channel on the dashboard and restart the bot to see the 2.0.0 announcement post.

## [1.17.1] - 2026-12-06

### Added
- Button voting for polls (1.17.1). New polls vote by button instead of number-emoji reactions: /poll posts one ActionRow with one button per option (max 5), each label carrying the option text and the live vote count (e.g. `PC — 7`, truncated to Discord's 80-character button label limit), all Secondary style. Clicking a button votes; clicking a different option moves your vote; clicking the option you already picked removes your vote — one vote per user, same rule as reactions had. Both the embed and the buttons update after every vote (the embed footer now reads "Click a button below to vote" on button polls), and when a poll ends the buttons are disabled so no more votes can come in. The vote write is atomic (code-review finding M-11): instead of the old read-modify-write through saveVotes, each vote is a single JSON_SET / JSON_REMOVE statement touching just that user's entry, and the handler re-reads the poll before refreshing so the tally it renders is fresh — two votes landing at the same instant can't lose one. Old reaction polls are untouched: src/events/pollReactions.js is kept as-is, /poll-end and /poll-results work unchanged (poll-results shows the button footer for button polls), and a `buttons` flag on the polls table (TINYINT, fresh installs from sql/premium.sql, existing installs from the startup self-heal in src/utils/database.js) tells the code which kind a poll is. The handler is a new src/events/pollButtons.js InteractionCreate listener (customId `poll_vote:<messageId>:<idx>`), deferring ephemerally first so a slow database can't blow the 3s window, ignoring bot users and ended polls, and logging failures through the error logger as `poll-vote-button` instead of failing silently. Verified by tmp/verify-1.17.1.js (package.json is 1.17.1 with the changelog entry, node --check on every edited file, the button row builder's labels/customIds/styles/truncation/disabled-when-ended, the full simulated vote flow — first vote records via JSON_SET with a re-read before the refresh, moving a vote takes it off the old option, clicking the same option again removes it via JSON_REMOVE, an ended poll rejects the vote with nothing written — the embed and the buttons both updating with the new counts after each vote, the ephemeral confirmations, endPoll disabling the buttons, the /poll command no longer adding setup reactions and inserting buttons=1, the reaction handler untouched, and the buttons migration present in premium.sql and the startup self-heal) and check-deploy.js (39 top-level, 0 problems — unchanged; no command definition changed). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the poll command, the vote handler, and the polls util); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, start a test poll with /poll and vote with the buttons — confirm the count on the button and in the embed both move, moving your vote takes it off the old option, and clicking your pick again removes it.

## [1.17.0] - 2026-12-06

### Fixed
- Poll votes never saving (1.17.0). A Nov 27 poll in #the-mead-hall ("Hey yall what do you play on…", Xbox / Playstation / PC) collected ~11 member reactions, but its embed stayed at 0 total votes and the dashboard Polls page showed no options and 0 votes. Root cause: `JSON.parse()` applied to values mysql2 already returns parsed. In `src/utils/polls.js`, `getPollByMessage` did `JSON.parse(poll.options)` / `JSON.parse(poll.votes)`; since mysql2 parses JSON columns into arrays/objects, the parse threw and the catch reset options to [] and votes to {} — then `src/events/pollReactions.js` handleVote hit its `idx >= poll.options.length` guard (0 >= 0) and returned early, so every vote was dropped before saving and the embed never refreshed. The identical pattern lived in `src/dashboard.js` in the polls-tab normalization (`JSON.parse(p.options)`, `JSON.parse(p.votes …)`, `JSON.parse(p.final_counts)`), which is why the dashboard showed no options for that poll. Same bug class as the 1.16.19 Automod fix (mysql2 returns JSON columns already parsed; never blindly `JSON.parse()` a column value). The fix adds defensive `parseJsonArray` / `parseJsonObject` helpers in `src/utils/polls.js` (string → parse, already-parsed → use as-is, anything else/null → [] / {}, same defensive style as `normalizePingRoleIds` from 1.16.21) and uses them in both `getPollByMessage` and the dashboard polls normalization (finalCounts keeps its null-when-absent meaning). `endPoll` only writes `final_counts` via `JSON.stringify`, so it had no parse to fix. Also fixed the silent `catch {}` in `pollReactions.js` handleVote, which swallowed this failure for days with nothing logged: vote-handling errors are now logged through the error logger as command `poll-vote` (same shape as the ticket-close transcript failure), so a recurrence shows up in the error log instead of vanishing. The old poll's votes are unrecoverable from the database (its `votes` column is `{}`); they could only be reconstructed by reading the reactions still on the Discord message. Verified by `tmp/verify-1.17.0.js` (package.json is 1.17.0 with the changelog entry, `node --check` on the three edited files, a root-cause check that `JSON.parse` on an already-parsed array/object throws, `getPollByMessage` fed rows shaped the way mysql2 returns them — options as a real array and votes as a real object — surviving with all entries, the vote guard passing, and a simulated vote round-tripping through `saveVotes` with every vote intact, the JSON-string shape still parsing for backwards compatibility, null columns falling back to [] / {}, the `finalCounts` helper keeping parsed arrays and null, the dashboard normalization no longer blind-parsing any poll field, and the vote handler logging as `poll-vote` with no silent outer catch left). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the poll vote path and the dashboard polls route); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, react on a test poll and confirm the vote is counted in the embed and survives in the dashboard Polls tab.

## [1.16.23] - 2026-12-06

### Added
- Interactive poll stats on the dashboard (1.16.23). The 📊 Polls tab used to list every past poll with its bars inline and no way to see who voted. Each poll card now has a "📊 Poll stats — who voted" expander (a native `<details>` element on the same page, no new route or page): clicking it opens a detail view showing the counts and percentages per option expanded — each option as its own section with the bar re-rendered from the same `.bar-row` markup as the inline list — plus who voted for each option, grouped under the option they picked, as "Name (id)" labels. A poll with no votes says so plainly, and an option nobody picked says "No votes for this option." Voter names resolve through the `resolveGuildMemberLabels` added in 1.16.22 (`src/utils/userLabels.js`, guild nickname first, then global display name, then username): one resolve call covers every voter on the page, IDs are de-duplicated inside the resolver, votes for an option index that no longer exists are skipped, and a voter who left the server (or any failed lookup) falls back to "id (unknown user)" — a failed lookup can never break the page. The inline list is unchanged: every poll still shows its bars as before, and the detail is an addition, not a replacement. No database changes (votes already live in `polls.votes` as user_id → option index), no new routes, and no change to /poll, /poll-results, voting, ending, or the results chart — dashboard display only. Verified by `tmp/verify-1.16.23.js` (version/changelog, `node --check` on the edited JS, voter grouping by option with invalid indices skipped, route enrichment wiring, and a template render of the polls cards showing the inline bars, the expander with expanded counts and per-option voter lists, the unknown-user fallback, and the no-votes case) and `check-deploy.js` (39 top-level, 0 problems — unchanged; no command definition changed). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the dashboard route and the settings template); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, open the dashboard's 📊 Polls tab, click a poll's "Poll stats — who voted" expander, and confirm it shows the expanded counts and who voted for each option.

## [1.16.22] - 2026-12-06

### Added
- User names in the dashboard Birthdays list (1.16.22). The 🎂 Birthdays tab's "Upcoming birthdays" list used to show only the raw user ID as a `<@id>` code snippet plus the date, so you had to guess who each row was. Each row now shows the member's name as a "Name (id)" label next to the date (the date and year render exactly as before, and the ID stays in the label). Names resolve through a new `resolveGuildMemberLabels` in `src/utils/userLabels.js` (same shape as the existing `resolveUserLabels` used by the staff list and analytics leaderboards, and exported alongside it): one `GET /guilds/{guildId}/members/{userId}` call per unique ID via the dashboard's bot-token REST client, preferring the server nickname, then the global display name, then the username. A member who left the server (or any failed lookup) falls back to "id (unknown user)", and the template falls back to the raw ID if a row was never enriched — a failed lookup can never break the page. Lookups only happen on the Birthdays tab itself, so no other settings tab pays for them, and the list is capped at 50 with IDs de-duplicated inside the resolver. No database changes (the birthdays table already has user_id), no new routes, and no change to birthday announcements, the /birthday commands, or the birthday role — dashboard display only. Verified by `tmp/verify-1.16.22.js` (resolver: nickname preferred, then global name, then username, unknown-user fallback, de-duplication, fetch-throw safety; route enrichment shape; template render of the birthdays rows) and `check-deploy.js` (exit 1 in this sandbox, same as the 1.16.21 baseline — placeholder token in config.json, not this change; no command definition changed). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the dashboard route, the label util, and the settings template); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, open the dashboard's 🎂 Birthdays tab and confirm each upcoming birthday shows the member's name next to the date.

## [1.16.21] - 2026-12-06

### Added
- Per-panel ticket ping roles — several roles per panel, pinged when a ticket is opened (1.16.21). When a ticket is created from a ticket panel, the bot now pings the panel's configured roles in the new ticket channel alongside the creator (`<@&role>` mentions in the public open message, not in an ephemeral reply). Each panel has its own list of several roles, and there is a global list for the legacy default panel from /ticket-setup: a panel's own roles win, otherwise the global list, otherwise no ping — and the panel's staff role is never pinged unless it was explicitly configured as a ping role. Roles that no longer exist in the guild are skipped silently. Configuration is dashboard-only (no new slash command): the 🎫 Tickets tab has a multi-select for the default panel's ping roles in the ticket settings form, a Ping roles column on every panel row with its own multi-select and Save button, and a ping-roles multi-select on the Add a panel form (all following the Automod exempt-roles multi-select pattern). The new columns are `ticket_panels.ping_role_ids` and `guild_settings.ticket_ping_role_ids` (JSON; mysql2 returns them already parsed, and the code normalizes string/NULL/missing shapes the same way the 1.16.19 fix taught it to) — fresh installs get them from `sql/schema.sql`, existing installs from the startup self-heal in `src/utils/database.js`, and panel creation falls back to the legacy insert if the column is not there yet, so nothing breaks. New route `POST /api/guilds/:id/ticket-panels/:panelId/ping-roles` saves a panel's list (replaces it outright, so clearing the selection falls back to the global list; role ids are validated against the guild and the save is audited as `ticket.ping-roles`); the panel-create route and the settings save handler accept the new lists the same way. Verified by `tmp/verify-1.16.21.js` (13/13: package.json is 1.16.21 with the changelog entry, `node --check` on every edited file, the ping resolver prefers panel roles over global and handles parsed arrays, JSON strings, NULL, and missing columns, the mention builder pings only roles that still exist (cached or fetched, deleted ones skipped), the ticket-create handler calls the resolver and builder exactly once each and only inside the create-modal branch with nothing ping-related in close/reopen/claim, the guild-settings column/param lists stay in sync with the ping roles saved as JSON, panel creation stores the roles and falls back to the legacy insert when the column is missing, the ping-roles update writes the row, both new columns are in the startup self-heal and `sql/schema.sql`, the dashboard has the ping-roles route plus the settings and panel-create handlers and normalizes panels for render, the Tickets tab renders the global picker, the per-panel picker with saved roles selected, and the add-panel picker, and the client script keeps every selected ping role on panel create) and `check-deploy.js` (exit code unchanged vs 1.16.20 — it exits 1 in this sandbox on both, from the placeholder token in config.json, not from this change; no command definition changed). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the ticket-create handler, the settings/panel code, and the dashboard routes/templates); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, open the dashboard's 🎫 Tickets tab, set ping roles on a panel, open a ticket from that panel, and confirm the roles are pinged in the new ticket channel.

## [1.16.20] - 2026-11-21

### Added
- Per-type log channels plus a master log channel (1.16.20). Every log the bot emits now belongs to one of seven types — member (joins, leaves, bans, kicks, timeouts, role changes), message (deleted/edited messages, bot-join flags, confession review queue), moderation (mod command usage, user reports, AFK voice kicks), ticket (close logs + transcripts), invite (joins via invite, invite rewards), antinuke, and automod — and each type has its own channel setting plus one master channel per server. Routing (new `src/utils/logChannels.js`): a log goes to its type's channel if set, else to the master channel if set, else nowhere — a server with nothing configured logs exactly as before, and a type set to Off never falls back to the master. The settings live in a new `log_channels` table (one row per guild; created by the startup self-heal in `src/utils/database.js` and added to `sql/schema.sql`), and all nine log emitters now resolve through it (`memberLog`, `messageLog`, `botTracker`, `confessions`, `interactionCreate` mod-command logs, `afkVoice`, `report`, `tickets`, `inviteTracker`, `inviteRewards`, `antinuke`, `automod`). Migration is lazy and lossless: the first read seeds the new table from the existing per-table settings, filling only columns that are still NULL — existing per-type channels stay exactly as-is, the general log channel becomes the master, and the one legacy quirk is preserved (invite logs used to fall back to the welcome channel, so the invite type is seeded from the invite log channel or the welcome channel, and the invite emitter still falls back to the welcome channel when the type is unset and no master is set). The legacy setters (`guildSettings`, `premiumSettings`, `memberLog`, `automod`) mirror a log channel into the new table only when its value actually changed, so the old slash commands (`/setup`, `/logging`, `/modlog-setup`, `/automod-setup`, `/antinuke-setup`) and dashboard pages keep working and keep writing where they always did, while the dashboard's new 📋 Log Channels tab (the 41st settings module, with a master picker plus one picker per type — channel, Use master, or Off — and a "Currently going to" line per type that updates live after a save) is the central place to manage them; it saves through new GET/POST `/api/guilds/:id/log-channels` routes (same auth and per-guild checks as the other settings routes, channel ids validated against the guild, unknown ids ignored, saves audited as `log-channels.save`, plain-form POSTs redirect with `?saved=1`). The three old dashboard pickers (general mod log channel, moderation modlog, automod log channel) now show the effective channel each type resolves to instead of the raw legacy value, and `/logging status`, `/setup`, `/automod`, `/automod-setup`, `/safety-status`, `/antinuke-status`, and `/antinuke-setup` show the effective channel the same way. Verified by `tmp/verify-1.16.20.js` (25/25: package.json is 1.16.20 with the changelog entry and the log_channels table + router exist, the 1.16.18 responsive CSS and module picker are intact, the settings script navigates the picker to the module URL, the route changes are only the two log-channels routes — 160 routes, check-deploy unchanged, the local-admin login and stubbed Discord OAuth callback work, the settings page renders the picker with all 41 modules, every module renders with the picker and the right module selected (all 41), the Temp VC tab still lists the hubs with the add form, the Automod page renders for a fresh guild with no saved row, for a guild with a saved row as mysql2 returns it (JSON columns parsed into arrays) with the saved banned words and exempt role/channel actually displayed, and for saved rows stored as JSON strings and as NULL, the Logs page renders for a fresh guild (no log channels set — every type resolves to nowhere) and for a guild with legacy settings seeded from them (master = general log, member = logging_settings, message = premium modlog, moderation = general log, ticket = ticket log, invite = welcome channel, antinuke/automod on Use master), the log-channels API GET returns the raw + effective channels for the seed guild, the API POST saves master + per-type channels, ignores unknown ids, audits the save, and persists, a plain form POST redirects with ?saved=1, routing resolves per-type first, then master, then nowhere, with Off silencing a type despite the master, the invite type falls back to the welcome channel when unset with no master set (and never when set to Off), the legacy setters mirror a changed log channel into log_channels (settings, premium, automod, memberLog) while an unrelated settings save touches nothing, the home, staff, docs, version, and style.css pages render, and the full pass — all 160 routes authenticated plus all 160 unauthenticated, with staff routes working for the local admin and guild routes staying Discord-only — against the real dashboard booted on a test port with a mocked config, an in-memory fake database, and a stubbed Discord API) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the log emitters, the settings setters, and the dashboard routes/templates); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, open the dashboard's 📋 Log Channels tab and confirm it shows the current log channels (seeded from the existing settings), set a master channel, and confirm a log type set to Use master lands in the master channel while a type set to Off logs nothing.

## [1.16.19] - 2026-11-21

### Fixed
- Automod settings page 500 for any guild with a saved Automod row (1.16.19). Root cause: the dashboard route passed the raw `automod_settings` row to the settings template, and the template `JSON.parse()`s the `banned_words`, `exempt_roles`, and `exempt_channels` fields — but mysql2 returns JSON columns already parsed as JS arrays, so `JSON.parse([])` throws ("Unexpected end of JSON input") and the page 500s at `settings.ejs:1245` (the exempt-roles select; the banned-words parse is swallowed by its try/catch, so saved banned words also silently failed to display). Fresh guilds rendered fine because with no row the template falls back to the string `'[]'`. The crash started on Angels Of Mist right after Automod was enabled with defaults, because that save created the first row. The fix normalizes the three JSON columns back to JSON strings in the settings route (data layer, one place, `src/dashboard.js`) so the template always sees the shape it was written for; no template, command, route, or setting behavior changed. Verified by `tmp/verify-1.16.19.js` (17/17: package.json is 1.16.19 with the changelog entry and the route normalizes the automod JSON columns, the 1.16.18 responsive CSS and module picker are intact, the settings script navigates the picker to the module URL, no command or route changes — 158 routes, check-deploy unchanged, the local-admin login and stubbed Discord OAuth callback work, the settings page renders the picker with all 40 modules, every module renders with the picker and the right module selected (all 40), the Temp VC tab still lists the hubs with the add form, the Automod page renders for a fresh guild with no saved row, for a guild with a saved row as mysql2 returns it (JSON columns parsed into arrays) with the saved banned words and exempt role/channel actually displayed, and for saved rows stored as JSON strings and as NULL, the home, staff, docs, version, and style.css pages render, and the full pass — all 158 routes authenticated plus all 158 unauthenticated, with staff routes working for the local admin and guild routes staying Discord-only — against the real dashboard booted on a test port with a mocked config, an in-memory fake database, and a stubbed Discord API) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the dashboard's settings route); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, open the Automod tab for Angels Of Mist and confirm it loads and shows the saved settings.
## [1.16.18] - 2026-11-21

### Changed
- Dashboard redesign: responsive layout plus a settings module picker (1.16.18). Presentation/layout only — no bot commands, routes, settings keys, or settings behavior changed. The stylesheet grows from one breakpoint (820px) to a stepped set: wide screens (1400px+) get a wider content column (1240px), tablets (1024px) get a tighter settings gap and a narrower sidebar, phones (640px) wrap the header, shrink paddings, keep form text at 16px so iOS does not zoom on focus, and scroll any table that is not already in a `.table-scroll` wrapper inside its panel instead of forcing the page wider, and the smallest phones (480px) shrink headings and hide the header username/role text (the avatar stays). Long unbreakable strings in the settings panel wrap, images never exceed the content width, and the analytics/polls bar rows — the inline flex rows with fixed-width spans that overflowed on a phone — are now `.bar-row` classes that wrap below 640px. The settings sidebar's ~40-module link list is now a dropdown: a `<select id="module-picker">` with every module as an option and the current one selected, navigating with a plain page load to `/guilds/:id/:module` (the same URL scheme as the old links) via the existing delegated change handler in `dashboard/public/js/settings.js`; the old links survive inside a `<noscript>` block so the picker still works with JavaScript off. The 1.16.17 Temp VC hub list and add form are untouched. Verified by `tmp/verify-1.16.18.js` (14/14: package.json is 1.16.18 with the changelog entry, the responsive CSS has the stepped breakpoints plus the header wrap, table scroll, and 16px form-text rules, the settings template has the module picker with the old links only inside noscript and the Temp VC hub UI intact, the settings script navigates the picker to the module URL, no command or route changes — 158 routes, check-deploy unchanged, dashboard.js untouched by this release, the local-admin login and stubbed Discord OAuth callback work, the settings page renders the picker with all 40 modules in the sidebar order, every module renders with the picker and the right module selected (all 40), the Temp VC tab still lists the hubs with the add form, the home, staff, docs, version, and style.css pages render, and the full pass — all 158 routes authenticated plus all 158 unauthenticated, with staff routes working for the local admin and guild routes staying Discord-only — against the real dashboard booted on a test port with a mocked config, an in-memory fake database, and a stubbed Discord API) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the dashboard's stylesheet, settings template, and settings script, and the standing rule is to restart both on every deploy); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). This pull also lands 1.16.15, 1.16.16, and 1.16.17 if they have not been deployed yet — note 1.16.17's deploy still needs `npm run deploy` (its `/tempvc setup` signature changed), so run that too if it has not been run yet. After the restarts, open the dashboard on a phone and on a wide desktop and confirm the settings page, the module dropdown, and a staff page all render and the dropdown switches modules.
## [1.16.17] - 2026-11-21

### Added
- Multiple temp VC hubs per server, and the bot creates the hub channel itself (1.16.17). Until now a server had one temp VC hub: one "join to create" voice channel and one category, set with `/tempvc setup` (or the dashboard's two dropdowns). Now a server can have up to 10 hubs — one hub channel per category — and adding one works the way Ace asked: tell it the category, give it the channel name, and it creates the channel in Discord. `/tempvc setup` is now `/tempvc setup add|remove|list`: `add` takes a category and a name (1–100 characters), creates the voice channel in that category, and registers the hub; `remove` takes the hub channel, unregisters it, and deletes the Discord channel too if the bot created it (an admin-made or legacy channel is only unregistered, never deleted); `list` shows every hub with its category and flags any hub whose channel or category no longer exists in Discord as stale. Joining any hub channel spins up a personal temp channel in that hub's category, exactly as before ("{name}'s Channel", deleted when empty); the `/tempvc` owner commands (limit, lock/unlock, rename, kick, claim) are untouched and work on temp channels from any hub. The dashboard Temp VC tab matches: it lists the hubs with a Remove button each, plus an add form (category dropdown + channel name) that creates the channel through Discord's REST API. Hubs live in a new `tempvc_hubs` table (guild_id, create_channel_id, category_id, created_by_bot, created_at), created by the same startup self-heal as `guild_bot_identity` and added to `sql/schema.sql` for fresh installs. Existing servers lose nothing: a server with no hub rows keeps working on its old single-hub guild settings with zero action, and the first time any hub is managed (command or dashboard) the legacy hub is migrated into the table — including its category, or the hub channel's own category when none was set — so it shows up in `list` and can be removed; the legacy settings are never cleared by the migration, and the dashboard no longer shows the old two dropdowns. One exception to "never cleared": removing the migrated legacy hub also clears the legacy settings — otherwise the next hub action would migrate it straight back and the removal would not stick. A failed hub save never leaves an orphan: if the database write fails after the Discord channel was created, the channel is deleted again and the error is reported plainly (the save goes through `queryDetailed`, the wrapper built for exactly this in 1.15.39). The 10-hub cap is enforced in both the command and the dashboard, and both need the bot to have Manage Channels — a missing permission gets a clear error instead of a silent failure. Deploying needs `npm run deploy` (the `/tempvc setup` signature changed from flat options to subcommands) plus the usual restart of BOTH the bot and the dashboard. Verified by `tmp/verify-1.16.17.js` (23/23: package.json is 1.16.17 with the changelog entry, the tempvc_hubs table is in sql/schema.sql and the database.js self-heal, the deploy shape is a `/tempvc setup` group with add/remove/list and the owner group untouched, check-deploy.js passes with unchanged counts, the dashboard no longer saves the legacy tempvc keys from the settings form, a hub join spawns in the hub category while a non-hub join with hubs present spawns nothing, the legacy fallback works with no hub rows and with the database down, leaving an empty temp channel deletes it and its row, migrateLegacyHub inserts the legacy hub once (created_by_bot=0) and is then a no-op, setup add creates the channel and registers the hub with the 10-hub cap enforced, setup add reports a missing Manage Channels permission (50013) plainly and deletes the channel again when the save fails, setup remove deletes a bot-created channel but keeps a legacy one and errors on a non-hub, setup list shows the hubs, flags stale ones, and migrates the legacy hub, the local-admin login and stubbed Discord OAuth callback work, the Temp VC tab migrates the legacy hub and lists it with the add form, the hub API creates the Discord channel and registers the hub (bad input 400s, a forbidden category 403s naming Manage Channels), the hub API remove deletes a bot-created channel but keeps a legacy one, clears the legacy settings on legacy removal, and 404s an unknown hub, a stale hub renders as stale on the tab, the settings POST ignores the legacy tempvc keys, and the full pass — all 158 routes authenticated plus all 158 unauthenticated, with staff routes working for the local admin and guild routes staying Discord-only — against the real dashboard booted on a test port with a mocked config, an in-memory fake database, and a stubbed Discord API) and `check-deploy.js` (39 top-level, 0 problems — the flat/leaf counts are unchanged: the `setup` leaf is now a group with three subcommands instead of one optioned subcommand). Server needs `git pull` + `npm run deploy` (command signature changed) + restart BOTH the bot and the dashboard (the change lives in the voice handler, the setup command, and the dashboard routes/templates); no `npm install` (no dependency changed). This pull also lands 1.16.15 and 1.16.16 if they have not been deployed yet. After the restarts, in #botspamtemp run `/tempvc setup add` with a category and a name and confirm the hub channel appears in Discord in that category, join it and confirm a personal temp channel opens in the same category and is deleted when it empties, run `/tempvc setup list` and confirm the hub shows, then `/tempvc setup remove` and confirm the hub channel is deleted; on the dashboard open the Temp VC tab and confirm the hub list and the add form create a hub the same way.
## [1.16.16] - 2026-11-21

### Fixed
- Dashboard crash on backup: `ERR_STREAM_WRITE_AFTER_END` ("write after end") killing the dashboard process (1.16.16). Root cause: `runBackup()` in `scripts/backup-db.js` piped mysqldump → gzip → file, then called `out.end()` in the mysqldump `close` handler — which races gzip's asynchronous flush, so the file was ended before gzip finished writing. Under load the file came out truncated (a 10-byte file — just the gzip header — reported as a successful backup) and, on the server's Node 20.5.1, the late flush write threw `ERR_STREAM_WRITE_AFTER_END` as an unhandled stream error and killed the process (the 1.16.14/1.16.15 dashboard deaths and the Nov 16 log row #179; the adjacent Discord 429 guild-access-check line was a separate rate-limit symptom, not the crash). The fix never ends `out` manually (pipe() ends it once gzip flushes), declares success only once both mysqldump has exited AND the pipeline has drained, unlinks partial files only after the drain, attaches the `finish` listener at setup so it can't be missed if the pipeline already drained, and resolves stream errors (gzip, file, dump stdout) as failed backups instead of crashing. Verified by `tmp/verify-1.16.16.js` (7/7: package.json is 1.16.16 with the changelog entry, the manual `out.end()` is gone with error listeners on the streams and success gated on exit code plus pipeline drain, a large fake dump writes a complete byte-identical backup, three backups under threadpool flood all write complete files instead of truncating, a mysqldump exit-1 failure resolves as failed with the partial file unlinked, and a missing mysqldump still resolves as a failed start so backup-now keeps its 500) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the backup script both processes load — the bot runs the daily 03:00 backup from it, the dashboard runs backup-now); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, click Backup now on the Staff Backups page and confirm a complete backup file appears and the dashboard stays up.

## [1.16.15] - 2026-11-21

### Changed
- Auto-translate log rows get their own section on the Staff Errors page (1.16.15). The bot's auto-translate handler logs a warn on every 429 rate limit, and those rows repeat constantly and flood the list (30 in a single check on Nov 17) — they now live under a "🌐 Auto-translate" section below the main table, newest 25, while the main table shows the 100 newest rows that aren't auto-translate. A row counts as auto-translate when its command is `translate` and its message starts with "Auto-translate failed: " — the `/translate` slash command's own failures are logged as "/translate failed: ..." by the interaction handler, so the message prefix is what keeps the two apart, and the split is by row content, so old rows move to the new section automatically with no migration and no new column. New auto-translate rows also carry `context: { source: 'auto-translate' }`, shown on the error detail page. Both tables keep the same row actions: Details links, resolved marks, row checkboxes feeding the same Purge selected button, and a per-table select-all. The level/command/shard filters apply to both sections, the `/api/staff/errors` JSON endpoint is unchanged, and the page route, row ids, and the error-log watch's newest-row watermark are unaffected. Verified by `tmp/verify-1.16.15.js` (15/15: package.json is 1.16.15 with the changelog entry, the route splits the query into the main list and the auto-translate section, new rows carry the structured context tag, the view has the guarded auto-translate section, the local-admin login and stubbed Discord OAuth callback work, the version page shows 1.16.15 and nested query params don't break the errors filter, the errors page puts auto rows only in their section (capped at the newest 25) and keeps main rows — including the `/translate` command failure — in the main table, the filters apply to both sections, an auto row's detail page renders and resolve marks it resolved, purge selected deletes rows from both sections, the API still returns all rows, and the full pass — all 156 routes authenticated plus all 156 unauthenticated, with staff routes working for the local admin and guild routes staying Discord-only — against the real app booted on a test port with a mocked config, an in-memory fake database seeded with mixed error rows, and a stubbed Discord API) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + restart BOTH the bot and the dashboard (the change lives in the dashboard route, the errors template, and the staff page script, and the standing rule is to restart both on every deploy); no `npm install` (no dependency changed), no `npm run deploy` (no command definition changed). After the restarts, open the Staff Errors page and confirm the auto-translate rows sit in their own section and the main list no longer shows them.

## [1.16.14] - 2026-11-21

### Changed
- Express upgraded 4.22.3 → 5.3.0, on branch `express-5` until merged (1.16.14). The migration guide was checked against the whole dashboard: zero removed-API hits (no `app.del()`, `req.param()`, two-argument `res.json`/`res.send`/`res.redirect`, `res.redirect('back')`, `sendfile`, `express.static.mime`, `hidden`/`from` options, singular `acceptsCharset`/`acceptsEncoding`/`acceptsLanguage`, or `app.param`/`router.param` signatures), no wildcard (`*`), optional (`?`), or regexp route paths in any of the 156 routes, all `req.query` reads are flat keys, every `res.status(...)` call passes a valid integer (the one variable status is clamped to 400/403 by construction, and `addMapping` errors only ever carry 400/500/502), the public folder has no dotfiles (so the new `dotfiles: "ignore"` default changes nothing), and `express-session` 1.19.0 already supports Express 5. Three code changes were needed: the query parser is pinned to `extended` with `app.set('query parser', 'extended')` because Express 5 defaults to the "simple" parser; the error handler returns early when headers are already sent, because Express 5 now forwards async-handler rejections there and a second response would throw; and the `app.listen` callback now checks its error argument, because Express 5 passes listen errors (e.g. EADDRINUSE) to the callback instead of throwing them. No codemod was run — every codemod's pattern was grepped for by hand and none of them occur in the code, so a codemod run would have been a no-op. Verified by `tmp/verify-1.16.14.js` (13/13: package.json pins ^5.3.0 with 5.3.0 installed, every migration pattern is gone from the code, the three Express 5 changes are present, the local-admin login works over a urlencoded form, the stubbed Discord OAuth callback lands on /servers and lists the guild, public routes answer correctly, the query-parser pin survives nested query params, backup-now's 500 names the missing mysqldump (not installed in this sandbox), an unknown path gets the Express default 404, a throwing route returns the 500 error page, and the full pass — all 156 routes authenticated plus all 156 unauthenticated, with staff routes working for the local admin and guild routes staying Discord-only — against the real Express 5 app booted on a test port with a mocked config, an in-memory fake database, and a stubbed Discord API) and `check-deploy.js` (39 top-level, 0 problems — unchanged). The 1.16.13 suite still passes 4/6 — its 2 failures are this release's intended changes (the version pin now reads 1.16.14, and express is ^5.3.0 instead of ^4.21.0); every EJS view still renders. Server needs `git pull` + `npm install` (dependency change) + restart BOTH the bot and the dashboard (the change lives in the dashboard's web framework; the standing rule is to restart both on every deploy); no `npm run deploy` (no command definition changed). After the restarts, open the dashboard, log in, and spot-check a settings page, a staff page, and a POST action; then confirm the bot still answers slash commands.

## [1.16.13] - 2026-11-21

### Changed
- EJS upgraded 3.1.10 → 7.0.2 (1.16.13). The breaking changes were read from the installed package, not assumed: EJS 7 ships dual CJS/ESM with the CommonJS surface (`require('ejs')`, `ejs.__express = ejs.renderFile`) unchanged, so Express keeps loading it the same way (`app.set('view engine', 'ejs')` — no code in src/ requires EJS directly); the v6 prototype-pollution mitigation copies locals onto a null-prototype object by default (`unsafePrototypeLocals: false`), so a `__proto__` key in render data can't pollute Object.prototype and inherited properties of a passed locals object aren't visible — our routes only pass plain-object literals, so nothing needed changing there; and the engines field is still `>=0.12.18`, so the server's Node 20.5.1 is fine. The dependency is the only change in this release — no template or dashboard code was touched, and the lockfile drops EJS 3's build-only transitive deps (jake, filelist, and friends) with nothing else removed. Verified by `tmp/verify-1.16.13.js` (6/6: package.json pins ^7.0.2 with 7.0.2 installed, no other dependency changed, `ejs.__express` is still `renderFile`, no template uses a removed include directive, a `__proto__` payload neither leaks into scope nor pollutes Object.prototype while own-property locals render, and all 69 renders pass — the 8 top-level views, settings.ejs once per each of its 40 modules, setup.ejs once per each of its 8 steps plus the finish-saved variant, staff.ejs once per each of its 12 sections, and the 3 partials rendered directly, with the rendered set asserted against the expected list so a skipped view fails) and `check-deploy.js` (39 top-level, 0 problems — unchanged); a scratch comparison rendered the same 69 cases under both EJS 3.1.10 and 7.0.2 with byte-identical output, so the pages look exactly the same on the new version. Server needs `git pull` + `npm install` (dependency change) + restart BOTH the bot and the dashboard (the change lives in the dashboard's template engine, and the standing rule is to restart both on every deploy); no `npm run deploy` (no command definition changed). After the restarts, open each dashboard area once (home, a server's settings tabs, staff overview, wiki, changelog) and confirm the pages render as before.

## [1.16.12] - 2026-11-21

### Changed
- node-cron upgraded 3.0.3 → 4.6.0 (1.16.12). The only usage site is the daily DB backup in `scripts/backup-db.js:105` (`cron.schedule('0 3 * * *', ...)` via `startBackupSchedule`, wired up in `src/events/ready.js`), and that call is unchanged — v4 is a TypeScript rewrite, but the `schedule(expression, callback)` API the bot uses is identical, and the backup still registers the 03:00 job with the same expression, the same 30-day retention, and the same failure logging. Two things to know about v4: it requires Node >= 20 (the server runs 20.5.1, so that is satisfied, with no room to spare — the pending engines bump to >= 22.22.2 would keep this safe), and its `package.json` no longer exports the `./package.json` subpath, so anything that read the installed version via `require('node-cron/package.json')` must read the file directly instead (nothing in the bot did). No other dependency touched, no `npm audit fix`. Verified by `tmp/verify-1.16.12.js` (6/6: package.json pins ^4.6.0 with 4.6.0 installed, the backup schedule call is unchanged and is the only cron usage in the codebase, the 03:00 expression validates and junk does not, a v4 job scheduled on a 1-second interval actually fires and stays stopped after stop(), and the real startBackupSchedule() registers the 03:00 job) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + `npm install` (dependency change) + bot restart ONLY (the change lives in the backup script the bot loads at startup); no `npm run deploy` (no command definition changed), no dashboard restart (the dashboard does not use node-cron — but the standing rule is to restart both on every deploy, so restart the dashboard too). After the restart, check the bot log for "[backup] Daily backup scheduled at 03:00" and confirm the next backup runs at 03:00.

## [1.16.11] - 2026-11-21

### Changed
- Dependency majors, first pair: helmet 7.2.0 → 8.3.0 and express-rate-limit 7.5.1 → 8.7.5 (1.16.11). The dashboard's rate limiter moves from the renamed option `max` to `limit` in `src/dashboard.js` (same values — 15-minute window, 300 requests); the rename is a migration off a deprecated alias, not a crash fix — 8.7.5 still accepts `max` (`limit: notUndefinedOptions.max ?? 5` in its source), but `max` is deprecated and the supported name is `limit`, and no other rate-limit usage exists anywhere in `src/`. Helmet 8's breaking changes were checked against the dashboard's one-line setup (`helmet({ contentSecurityPolicy: false })`) and need no code change: CSP is disabled outright so the CSP throw-on-unquoted-directive change does not apply, no middleware was removed in v8, and the only behavior change that reaches us is HSTS max-age going from 180 to 365 days. Helmet 8 requires Node 18+ and the server runs Node 20.5.1, so that is satisfied. Express-rate-limit 8.0.0–8.2.1 were skipped deliberately (CVE-2026-30827) — the target is 8.7.5. No other dependency was touched and no `npm audit fix` was run. Verified by `tmp/verify-1.16.11.js` (10/10: package.json pins ^8.3.0 / ^8.7.5 with exactly 8.3.0 / 8.7.5 installed, the dashboard rate limiter uses `limit: 300` with the 15-minute window unchanged, helmet is still wired with CSP disabled, the real v8 limiter returns 429 after the limit (and the deprecated `max` still works as an alias), and the real helmet 8 sets the security headers with no CSP header) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + `npm install` (dependency change) + restart BOTH the bot and the dashboard (standing deploy rule — always restart both on every deploy, even when a release only needs one); no `npm run deploy` (no command definition changed).

## [1.16.10] - 2026-11-21

### Fixed
- Small audit fixes (1.16.10). Disabled commands are now logged: `src/events/interactionCreate.js` used to reply "Disabled" and return before `db.logCommand`, so an attempt at a disabled command was invisible in the command logs and the usage counters — the disabled branch now logs the attempt like any other execution (`success: false`, error message `Disabled (<reason>)`, keyed by the resolved flat name) before returning. `/reactionroles add` no longer claims success when the save fails: `src/commands/reactionroles/reactionroles-add.js` ignored the INSERT result, so a database failure still got a "Pair added" reply — the INSERT now goes through `db.queryDetailed` (the wrapper built for exactly this in 1.15.39), and a real error replies "Could not save pair" with the database's message instead, before any message edit; an OkPacket with affectedRows 0/1/2 all mean the pair is stored (0 = already exactly this pair), so only a genuine error takes the failure path. `src/commands/utility/poll.js` loses two stale bits: the "Bad duration" example date was "2026-11-14 15:00", already in the past (now "2026-12-25 15:00"), and the comment calling the public poll embed "the exception to ephemeral" predates 1.15.7, when all replies went public — it now just says polls are public so everyone can react. Verified by `tmp/verify-1.16.10.js` (9/9: source checks that the disabled branch logs with success false, the reaction-role INSERT uses queryDetailed with the error reply before the message edit, and poll.js has neither the stale date nor the stale comment; plus the real handlers against mocked dependencies — a failed INSERT replies "Could not save pair" with the DB message, a successful INSERT still rebuilds the message components and replies "Pair added", and a disabled command gets the Disabled reply and exactly one logCommand call with success false) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + bot restart ONLY (the changes live in the event handler and two command files); no `npm run deploy` (no command definition changed), no `npm install`, no dashboard restart.

## [1.16.9] - 2026-11-21

### Fixed
- Docs rewrite: every command reference in the user-facing docs now uses the consolidated names from 1.15.0 instead of the pre-1.15.0 flat names (1.16.9). Since the consolidation, `/ticket-setup` is `/ticket setup`, `/ban` is `/mod ban`, `/play` is `/music play`, and so on — but `docs/content.json` (65 guides + FAQ) and `README.md` still used the old flat names everywhere (~204 stale refs in the guides, ~100 in the FAQ, ~570 in the README), so anyone following the docs typed commands that no longer exist. All of them were rewritten mechanically from the canonical mapping in `src/handlers/consolidate.js` (`PARENT_MAP` + `UTILITY_TOOLS` + `stripPrefix`), and the mapping was verified to match the real `buildConsolidated()` output exactly (0 diffs: 39 top-level, 270 flat, 393 deployed paths, no duplicates) before the rewrite ran. The live command reference on the dashboard `/docs` page is fixed the same way: `src/utils/docs.js` (`scanCommands`) now maps each scanned flat name through the same `PARENT_MAP` / `UTILITY_TOOLS` / `stripPrefix` rules, so it emits consolidated names (`mod ban`, `ticket panel`, `tools poll`) and can never go stale again — categories are still keyed by the flat name, and the two message context-menu commands keep their own names since they have no slash form. The `/ask` system prompt in `src/utils/ai.js` now identifies the bot as Vikings Hall Clerk instead of AceBot. The scan's description regex also accepts double-quoted descriptions now: `/fun wordle`'s description is double-quoted, and the old single-quote-only regex silently skipped it, so wordle never appeared in the reference — it does now. Deliberately untouched, after checking each one by hand: `/invite` and `/version` in the docs are dashboard routes (both exist in `src/dashboard.js`), `logs/bot-errors.log` and `node scripts/restore-db.js` are a log file and a script (not commands), and `tabatkins/wordle-list` is a GitHub repo name — none of them are command references. Two genuine doc bugs found during the hand-check and fixed: the README's `/mediathreads set` never existed (the subcommand is `add`), and the stale `set-avatar` wording is gone with the rest. Known remainder, not fixed here on purpose: the presence-template default in `config.json` / `config.example.json` still says `Listening to /help` — that is a code default, not docs, so it belongs to a later code release, and the README still quotes it verbatim. Docs text only plus the one ai.js string — no command, dashboard, or behavior change. Verified by `tmp/verify-1.16.9.js` (checks the docs scan emits consolidated names with no flat names left, the rewritten content.json and README contain no stale flat references, the ai.js prompt says Vikings Hall Clerk, and the internal-only AceBot strings in `spotify.js` / `translate.js` / dashboard `settings.js` are untouched) and `check-deploy.js` (39 top-level, 0 problems — unchanged). Server needs `git pull` + dashboard restart ONLY (`npm run dashboard`); no bot restart, no `npm run deploy` (no command definition changed), no `npm install`.

## [1.16.8] - 2026-11-20

### Added
- Each server can now give the bot its own nickname and avatar picture, different per server, plus its own command prefix for later (1.16.8). The nickname is an admin-only top-level command /botidentity (standalone, with subcommands — same shape as /serverbackup): `set-name` (nickname, 1–32 characters), `show` (the nickname and picture this server is using, or that none is set), and `reset` (clears the nickname back to the bot's global name — it never touches the picture). The avatar picture is dashboard-only, on purpose — there is no avatar subcommand: a new Bot Identity tab in the per-server dashboard settings (same requireAuth + requireGuildAccess gate as every other per-server page — a Discord login with Manage Guild in that server; local dashboard accounts never get guild access, 1.16.6) with an image upload, a preview of the server's current per-server avatar, a reset back to the bot's global picture, and the nickname too. The same tab sets the server's command prefix (optional, up to 32 characters, blank = none). The bot's global username/avatar are untouched — this is per-guild only, through the bot's own GuildMember (setNickname / setAvatar in Discord, PATCH /guilds/{id}/members/@me from the dashboard, which talks to Discord's REST API directly with the bot token like the rest of the dashboard). The command requires the Administrator permission (setDefaultMemberPermissions, same as /serverbackup and /reactionroles-setup) and replies publicly with embeds, like the other setup commands — no ephemeral replies. Setting a name or picture updates the live member immediately and then saves it: nickname + avatar path in a new `guild_bot_identity` table (guild_id PK, nickname, avatar_path, updated_at), avatar files under `src/data/guild-avatars/<guildId>.<ext>` (gitignored). If the live change works but the save fails, the reply says so plainly instead of pretending it stuck. Pictures are validated as real images: the upload must be a PNG, JPG, or GIF under 8 MB, checked by magic bytes (a renamed non-image is rejected); the upload posts raw image bytes to the dashboard (no new dependency — the route uses express.raw, and the browser-side JS posts the file as the request body). Discord errors are mapped to plain words (missing Change Nickname permission, rate limit, rejected value) and never crash the command or the dashboard. The bot needs the Change Nickname permission in the server for both the nickname and the picture, checked before attempting either. On startup (ready.js, per shard — a shard only sees its own guilds) every stored identity is reapplied; a failure in one guild (missing permission, missing avatar file, rate limit) is logged, never thrown, so startup cannot die on one server. A new server has no stored identity, so guildCreate needs nothing. The command prefix is stored as a `prefix` column on the existing `guild_settings` table (NULL = none, added to the CREATE TABLE in sql/schema.sql and the MISSING_COLUMNS self-heal in src/utils/database.js, same as ticket_button_label) and loaded into memory at startup by a new `src/utils/guildPrefixes.js` (ready.js) — it is config for later only: no slash command was converted, the bot does not respond to prefix commands yet, and a dashboard prefix change takes effect on the next bot restart (the dashboard is a separate process). The table is created by an idempotent startup migration in `src/utils/database.js` (same self-heal pattern as sticky_messages / dashboard_accounts) and added to `sql/schema.sql` for fresh installs. Docs: the command reference picks it up automatically from the scan in `src/utils/docs.js` (new 'Bot Identity' category), and a "Bot identity" guide was added to `docs/content.json` (now 65 guides). Verified by `tmp/verify-1.16.8.js` (55 checks: magic-byte detection, 8 MB limit, avatar file roundtrip, DB roundtrip with nickname preserved across avatar saves and independent clears, reapply success/missing-permission/missing-file/no-identity paths, nickname-only and avatar-only resets, guild-prefix startup load, prefix roundtrip, dashboard identity view/URL/error mapping, nickname + prefix saves, avatar upload/reset over the mocked REST API, all three subcommands through the real execute(), missing-permission and too-long-name errors, DB-down reply, consolidated deploy shape, docs scan + guide, dashboard routes/views/JS source checks, and a render of the real settings.ejs identity tab) and `check-deploy.js` (39 top-level, 0 problems — the flat/leaf counts moved 269→270 and 267→268 for the new command). Server needs `git pull` + bot restart (required — the change lives in the command router, the new utils, and the ready handler) + dashboard restart (required — the new tab and routes live in the dashboard) + `npm run deploy` (new top-level command); no `npm install`. After the restarts, in #botspamtemp run `/botidentity set-name` as an admin and check the bot's name changes in that server only, then on the dashboard open the server's Bot Identity tab, upload a picture and check it changes, set a prefix and check it saves, restart the bot and confirm the name and picture come back, then `/botidentity reset` and confirm the global name returns and the picture is untouched.

## [1.16.7] - 2026-11-20

### Fixed
- The error detail page now shows the log context as readable JSON instead of "[object Object]" (1.16.7). The context column is stored as JSON and the MySQL driver hands it back as a parsed object, so the template's `<%= data.error.context %>` in `dashboard/views/staff.ejs` stringified it to "[object Object]" — which is why error #215 ("Uncaught exception: Unknown interaction", Nov 18) could not be traced to a button: its context was unreadable on the page. The fix is in one place: the GET /staff/errors/:id route now normalises `row.context` through a new `src/utils/formatErrorContext.js` helper before render — objects become pretty-printed JSON (2-space indent), JSON strings are parsed and pretty-printed, plain strings pass through unchanged, and null/empty values stay falsy so the Context section stays hidden. The template itself is untouched (still renders `data.error.context`, still escaped with `<%= %>` so HTML in a context can never inject), the stored data and the `error_logs` schema are unchanged, and errorLogger's redaction at log time is untouched. A sweep of the other dashboard views found no other place rendering a context/object raw — this was the only instance. Verified by `tmp/verify-1.16.7.js` (18/18: helper cases for object, JSON string, plain string, null/undefined, empty string, malformed JSON, nested objects/arrays, empty object, and numbers, plus renders of the real `staff.ejs` error-detail section for each shape confirming the keys/values appear and "[object Object]" never does, that a null context hides the section, and that HTML in a context is escaped; source checks that the route uses the helper, the template is unchanged, no other view renders `.context` raw, and no slash command file references the helper) and `check-deploy.js` (38 top-level, 0 problems — unchanged). Server needs `git pull` + dashboard restart ONLY (`npm run dashboard`); no bot restart, no `npm run deploy` (no command definition changed), no `npm install`. After the restart, open any error with a context (e.g. /staff/errors/215) and the Context box should show the actual keys and values instead of "[object Object]".

## [1.16.6] - 2026-11-20

### Added
- Local username/password dashboard accounts with Admin / Staff / Viewer roles, alongside the existing Discord login (1.16.6). Scope, decided by the owner: simple roles, not per-section permissions. The dashboard previously only let people in with Discord OAuth (GET /login redirected straight to Discord) and staff access was all-or-nothing. Now the login page offers both: the Discord button and a username + password form (POST /login/local). Passwords are hashed with Node's built-in crypto.scrypt (per-user random salt, timing-safe compare) — no new dependencies, nothing seeded, and no plaintext password or hash is ever logged. Failed logins are rate-limited (5 failures per username + IP, then a 15-minute lockout, in-memory) and every failure mode — unknown username, wrong password, disabled account, lockout — answers with the same generic "Invalid username or password." so nothing leaks which one it was. Roles: Viewer is read-only (may GET staff pages; every POST/DELETE staff route returns 403), Staff can do all current staff actions, Admin can do everything Staff can plus manage accounts at /staff/accounts (list, create, change role, enable/disable, reset password, delete), gated by a new requireAdmin (Discord owner OR local admin). Disabled accounts cannot log in. Guards: an admin cannot delete or disable their own account, and the last enabled admin cannot be deleted, disabled, or demoted. Every account mutation is written to staff_audit (actor is the Discord id or `local:<id>`, never a password). Local accounts never get guild access: requireAuth still requires a Discord session, so per-server settings pages stay Discord-only, and requireOwner routes (/staff/manage, broadcasts, Discord staff add/remove) stay Discord-owner-only — a local admin gets 403 there, not a redirect to login. Implementation: new `src/utils/localAccounts.js` (hashing, CRUD, lockout, last-admin guards) and `src/utils/dashboardAuth.js` (requireStaff / requireStaffWrite / requireAdmin / requireOwner / staffFlag / actorId / login handler / account API handlers), wired into `src/dashboard.js`; the new `dashboard_accounts` table is created by an idempotent startup migration in `src/utils/database.js` (same pattern as sticky_messages) and added to `sql/schema.sql` for fresh installs. All 18 mutating staff routes (server backups, presence, error purge/resolve, backup-now, bot flags, bottracking/antinuke settings, command/feature toggles, embed creator) moved from requireStaff to requireStaffWrite, and their audit/`resolved_by`/`reviewed_by` calls now use actorId(req) so they work for local logins instead of crashing on a missing Discord session. The header shows the local username and role when logged in that way, and the staff nav shows the Accounts link only to the Discord owner or a local admin. No slash command file changed, so no deploy is needed. Verified by `tmp/verify-1.16.6.js` (80/80 with the real util + middleware + API handlers against a mocked database: scrypt roundtrip/wrong-password/malformed-hash, username/password/role validation, duplicate (case-insensitive) rejection, role/reset/delete flows, last-admin demote/disable/delete refusals, login success session shape + last_login_at, identical generic error for wrong password/unknown user/disabled/locked-out, 5-failure lockout + per-IP scope + counter cleared on success, the full middleware matrix for viewer/staff/admin/Discord-staff/Discord-owner/nobody, self-delete/self-disable refusals, audit rows with no password in details, DB-down 503, source checks that no POST/DELETE staff route still uses plain requireStaff and that requireOwner ignores local accounts, plus login/staff/header template renders) and `check-deploy.js` (38 top-level, 0 problems — unchanged); the 1.16.5 suite still passes 39/39. Server needs `git pull` + dashboard restart ONLY (`npm run dashboard`); no bot restart, no `npm run deploy` (no command definition changed), no `npm install`. After the restart, log in with Discord once and create the first local admin at /staff/accounts — nothing is seeded, so that page starts empty.

## [1.16.5] - 2026-11-20

### Added
- The dashboard staff overview can now tell whether the bot is actually online (1.16.5). The bot process itself listened on no port — it only connects outbound to Discord — so the staff page hardcoded `botConnected: false` ("Bot not connected — the dashboard runs standalone..."). Now the bot runs a tiny localhost-only HTTP health endpoint: `GET /health` on 127.0.0.1:3011 (default; `health.port` in config.json, the dashboard is 3010 so there is no clash) returns `{ online, version, uptimeSeconds, shards: [{ id, ready }], guilds? }`. It is dependency-free (Node's built-in http), bound to 127.0.0.1 only — never 0.0.0.0, never exposed through nginx or the public dashboard domain — and answers even while Discord is briefly disconnected, reporting per-shard readiness honestly instead of a flat "true" (a hanging or throwing status provider still gets a fast answer with empty shards, via a 2s race cap; a listen failure is logged, never thrown, so the endpoint can never take the bot down). The endpoint lives in the ShardingManager process under `npm start` (readiness straight from the manager's shard states; the guild total is only attempted when every shard is ready and is omitted on any failure or timeout) and in `index.js` for the unsharded path only (`npm run start:unsharded` — shard workers have `client.shard` set, so they never try to bind the same port), sharing one util (`src/utils/healthServer.js`). The dashboard's GET /staff fetches it server-side through a new `src/utils/botHealth.js` helper (2s abort timeout, null on any failure or garbage payload), so a dead bot just leaves the page on the exact "not connected" wording as before and the page still renders fast; on a live answer the overview shows 🟢 Online (or 🟡 process running, no shards ready) with the version, uptime, guild count, and per-shard ready states. No slash command file changed, so no deploy is needed. Verified by `tmp/verify-1.16.5.js` (39/39 over real HTTP on ephemeral localhost ports: mixed/all-down shards, hanging and throwing providers, 404 on other paths, 127.0.0.1-only binding, healthPort defaults and garbage rejection, fetch helper with the bot up, down, black-holed, and returning junk, plus source checks that the manager and unsharded paths wire it, the dashboard fetches it and keeps the offline wording, no public /health route exists, and no command file references it) and `check-deploy.js` (38 top-level, 0 problems — unchanged). Server needs `git pull` + bot restart AND dashboard restart (both required — the endpoint lives in the bot, the fetch lives in the dashboard); no `npm run deploy` (no command definition changed), no `npm install`. After both restarts, open the dashboard Staff overview: it should show the bot online with its version, uptime, and shard states instead of "not connected"; stop the bot and reload and it should fall back to the old "not connected" line. To change the port, set `health.port` in config.json (bot and dashboard read the same file, so change it once) and restart both.

## [1.16.4] - 2026-11-20

### Added
- Deleted messages now say who deleted them, and the member log stops showing "By: unknown" for actions the bot itself took (1.16.4). Two related "who did it" fixes. (1) The message-delete log gains a `**Deleted by:**` line, between Author and Channel: when a mod (or the bot, e.g. a purge) deletes someone else's message, it names the deleter from the MESSAGE_DELETE audit entry (executor, matched on the author and the entry's channel); a bulk delete names the deleter from the MESSAGE_BULK_DELETE entry instead (target = the channel); when the author deletes their own message Discord writes no audit entry at all, so no entry after a careful check is reported honestly as "the author (deleted their own message)" — never a bare 'unknown'. The token/password redaction, the bot-author guard, the message_logs database row, and the edited-message handler are all unchanged. (2) The "who did it" resolver is now a shared helper (`src/utils/resolveActor.js`, used by both the member log and the message-delete log) that fetches the audit log twice — once immediately, once ~1.5s later — with a 30s freshness window (was one fetch, <10s). That closes the race that put "By: unknown" on the bot's own autorole: a member joined at 1:27 PM, the bot added The Einherjar + The Loyal in one roles.add(), and the GuildMemberUpdate event fired before Discord had written the audit entry, so the single immediate fetch found nothing even though the entry's executor was the bot itself. Same race could hit timeouts. Bans, unbans, timeouts, and role changes keep their exact log formats and still fall back to 'unknown' when no entry ever appears; the resolver still needs View Audit Log and never throws. No slash command file changed, so no deploy is needed. Verified by `tmp/verify-1.16.4.js` (39/39 through the real handlers with mocked guild/audit-log/message objects: a role change names the bot executor when the entry appears only on the second fetch, and still falls back to 'unknown' when no entry ever appears; a delete names the mod from a MESSAGE_DELETE entry, names the bulk deleter from a MESSAGE_BULK_DELETE entry, says self-deleted when no entry exists after retry, and rejects entries for the wrong author or the wrong channel; the timeout path still resolves; the bot-author guard, token redaction, and edited-message handler are untouched; no slash command file references the helper) and `check-deploy.js` (38 top-level, 0 problems — unchanged). The 1.16.1 suite now passes 32/37 — its 5 failures are this release's intended changes: the helper moved out of memberLogEvents.js into the shared file, the freshness window is 30s instead of 10s (so an 11s-old entry now resolves instead of reading 'unknown'), and the scope check now also sees resolveActor.js + messageLog.js. Server needs `git pull` + bot restart (required — the change lives in the event handlers); no `npm run deploy` (no command definition changed), no `npm install`, no dashboard restart. After the restart, delete a message as a mod and check the mod-log entry names you, delete your own message and check it says you deleted it yourself, and the next join's autorole entry should name the bot instead of 'unknown'.

## [1.16.3] - 2026-11-17

### Changed
- All ticket command replies are now ephemeral — only the user who ran the command can see them (1.16.3). Scope, decided by the owner: all 7 ticket commands (/ticket setup, /ticket panel, /ticket add, /ticket remove, /ticket claim, /ticket close, /ticket ratings). Implementation is central, in one place: the consolidated-command router (`src/handlers/consolidate.js`) arms a wrapper on `interaction.reply` / `deferReply` / `editReply` / `followUp` only for children of the /ticket parent (new helper `src/utils/replyEphemeral.js`), so no ticket command file changed and no command's wording, behavior, or permissions changed. The wrapper uses `flags: MessageFlags.Ephemeral` (the 1.15.29 pattern), never the deprecated `ephemeral: true`, and it does not skip replies carrying buttons/select menus. Safety: the ticket panel embed+button posted to a channel, the open/close notices and transcripts posted inside ticket channels, log posts, and ghost ping callouts all go through `channel.send`, never `interaction.reply`, so they stay public. The ticket panel button handler (`src/events/ticketInteraction.js`) marks the clicker's confirmations and error replies ephemeral directly ("Ticket created" and "Ticket closed" confirmations, plus the Not a ticket / No permission / Panel gone / User not found errors); the claim, add-user, and reopen button replies stay public because they ARE the in-channel notice (no separate `channel.send` exists for them), and the rating button handler was already ephemeral. The router's own "Missing permissions" error reply for /ticket is ephemeral too. Interaction with the 1.16.2 auto-delete wrapper: the ephemeral wrapper is armed after it, so it is outermost and the flag is set before the auto-delete wrapper inspects the options — an ephemeral ticket reply is never scheduled for deletion (it already vanishes for everyone but the invoker), which is why /ticket setup no longer fades after 60 seconds. /utility setup was left untouched: it only carries ticket settings as options (category/log channel/support role) and is a general setup command, not a ticket command. Verified by `tmp/verify-1.16.3.js` (57/57 through the real router with the real ticket children and a disabled DB: every ticket child's reply carries the Ephemeral flag, as do deferReply, editReply, followUp, and the router's permission-error reply; the panel post goes out via `channel.send` with no flag and still carries its button row; /ticket setup schedules no 60s auto-delete timer; a non-ticket command is byte-for-byte untouched; the button-handler sites check out; no ticket command file mentions Ephemeral) and `check-deploy.js` (38 top-level, 0 problems — unchanged). The 1.16.2 suite now passes 48/51 — its 3 failures are the intended behavior change and one strict source check: /ticket setup's reply no longer schedules a 60s timer (it is ephemeral now, so the timer expectation and its follow-on assertion fail), and the "only consolidate.js wires the auto-delete helper" check now sees the new helper legitimately reusing `isEphemeralOptions` from `replyAutoDelete.js`. Server needs `git pull` + bot restart (required — the change lives in the command router and the ticket button handler); no `npm run deploy` (no command definition changed), no `npm install`, no dashboard restart. After the restart, run a /ticket command in #botspamtemp and confirm only you can see the reply, while the panel in its channel stays visible to everyone.

## [1.16.2] - 2026-11-16

### Added
- The bot's public reply to a moderation or setup command now deletes itself after 60 seconds, so channels stay clean (1.16.2). Scope, decided by the owner: all 23 /mod subcommands (ban, unban, kick, timeout, warn, purge, clear, lockdown, slowmode, slowmode-schedule, slowmode-schedule-remove, tempban, tempban-cancel, tempban-list, snipe, editsnipe, report, safety-status, logging, threadarchive, afkvoice-setup, ghostping-setup, modlog-setup) and all setup commands — the 29 flat `*-setup` commands plus any invoked subcommand named `setup` (/utility setup, /mod logging setup, /fun trivia-daily setup). Implementation is central, in one place: the consolidated-command router (`src/handlers/consolidate.js`) arms a wrapper on `interaction.reply` / `deferReply` / `editReply` only for in-scope commands (new helper `src/utils/replyAutoDelete.js`), so no command file changed and no command's wording, behavior, or permissions changed. Safety: ephemeral replies are passed through untouched (e.g. /mod report); replies carrying buttons/select menus are never scheduled — checked both when the reply lands and again when the timer fires, in case the command edits components on later; only the main reply is ever scheduled, never a `followUp()`; the timer is `unref()`'d so it never keeps the process alive, and a delete that fails (message already gone) is swallowed. Explicitly never deleted: all log posts (member log via `memberLog.js`, modlog via `messageLog.js`, Automod log, and the "Mod log" post in `interactionCreate.js` — all `channel.send`, never `interaction.reply`) and ghost ping callouts (`ghostPing.js`, also `channel.send`). The router's own "Missing permissions" error reply for an in-scope command fades too; other error replies from in-scope commands fade as well (60s is enough to read them). The one deferred-reply command in scope (`/utility serverstats-setup`) is covered via the wrapped `editReply`. Verified by `tmp/verify-1.16.2.js` (51/51 through the real router with stub children: /mod ban and /ticket setup replies schedule one 60s unref'd timer and delete on fire; /economy balance is untouched with no `fetchReply` injected; ephemeral /mod report passes through unchanged; button replies and buttons-added-later are never deleted; defer+edit schedules on the edit and ephemeral defer does not; only the main reply deletes, never a followUp; an already-gone message never throws; the permission-error reply fades; source checks that only `consolidate.js` wires the helper and no log/ghost-ping file touches it; all 23 /mod children and all 29 `*-setup` flat commands resolve in-scope) and `check-deploy.js` (38 top-level, 0 problems — unchanged). The 1.16.1 suite still passes 36/37 — its one failure is its own time-bound scope check ("only memberLogEvents.js changed in src/"), which now sees this release's `consolidate.js` + `replyAutoDelete.js` changes; all 36 functional checks pass. Server needs `git pull` + bot restart (required — the change lives in the command router); no `npm run deploy` (no command definition changed), no `npm install`, no dashboard restart. After the restart, run a /mod command in #botspamtemp and watch its reply disappear after a minute, while the log entry in the log channel stays.

## [1.16.1] - 2026-11-16

### Added
- The member/moderation log now names the moderator who did it, like Discord's audit log (1.16.1). Kicks already showed a `**By:**` line (resolved from the audit log in `guildMemberRemove.js`); bans, unbans, timeouts, and role changes only named the target. All four now carry a `**By:** <tag> (<@id>)` line too: bans via `AuditLogEvent.MemberBanAdd`, unbans via `MemberBanRemove`, timeouts via `MemberUpdate`, role changes via `MemberRoleUpdate` — resolved by a new `resolveActor()` helper in `src/events/memberLogEvents.js` using the same pattern as the kick check (needs View Audit Log, matches a fresh entry <10s old for the target, falls back to `unknown` when there is no matching entry, no permission, or the fetch fails). A failed lookup never breaks the log post. The existing `**User:**`, `**Reason:**`, `**Until:**`, `**Added:**`/`**Removed:**` lines are unchanged, and kick handling, log channels/toggles, and all slash commands are untouched. Verified by `tmp/verify-1.16.1.js` (37/37: each event type names the moderator on a fresh matching entry and falls back to `unknown` for another target, a stale entry, no permission, a throwing fetch, and a missing executor; timeout-ending and bot updates still log nothing; a combined timeout + role change posts both lines with the moderator; a throwing logEvent still resolves) and `check-deploy.js` (38 top-level, 0 problems — unchanged). Server needs `git pull` + bot restart (required — the fix lives in the bot's event handlers); no `npm run deploy`, no `npm install`, no dashboard restart. After the restart, the next ban, unban, timeout, or role change in the log channel will show who did it; if a line reads `unknown`, the audit entry was older than 10s or the bot lacks View Audit Log.

## [1.16.0] - 2026-11-16

### Fixed
- Music voice joins work again — @discordjs/voice upgraded from ^0.18.0 to ^0.19.2, which has DAVE end-to-end encryption built in and on by default (1.16.0). Root cause, proven by the 1.15.40 close-code logger: every /music join died with voice close code 4017, which Discord's docs define as "E2EE/DAVE protocol required — This channel requires a client supporting E2EE via the DAVE Protocol" — since March 2026 Discord requires DAVE on all non-stage voice calls, and 0.18.0 never declares DAVE support in Identify, so the gateway sends HELLO then closes the connection during Identify, before Ready, and UDP is never attempted (Staff Errors rows #64–#72 and #73–#82). That is why the network, router, DNS, and region were all ruled out correctly and none of them could fix it. Fix: 0.19.2 sends `max_dave_protocol_version` in Identify (DAVE on by default; `@snazzah/davey` 0.1.12 is a hard dependency and ships a prebuilt `@snazzah/davey-linux-x64-gnu` binary, so no native compilation on the server). No music code changes were needed — the bot's voice API usage (`joinVoiceChannel`, `createAudioPlayer`, `entersState`, `AudioPlayerStatus`, `StreamType`, `createAudioResource` in `src/utils/musicQueue.js` and `src/commands/music/`) is unchanged in 0.19.x, and the 1.15.40 close-code logger still hooks correctly (Networking still emits 'close' with the code, and the instance is still reachable as `connection.state.networking`). discord.js stays 14.22.1 — not bumped. The lockfile also dedupes `discord-api-types` 0.37.120 → 0.38.59 (the nested copies under the discord.js packages are gone; 0.19.2 requires the newer range) — a consequence of the voice upgrade, not a separate bump. Verified by `tmp/verify-1.16.0.js` (14/14, live: a local TLS WebSocket server playing the voice gateway captured the real Identify from the real 0.19.2 `Networking` class — `max_dave_protocol_version` is 1 with default options and 0 with `daveEncryption: false`; replaying the gateway's 4017 close proved the 1.15.40 close-code listener still receives the code; the real `musicQueue.js` loads under 0.19.2) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). The 1.15.40 suite (18/18), 1.15.22 voice-diagnostics suite (16/16), and full-stack 1.15.39 (21/21) all still pass. **Server needs a Node upgrade first — 0.19.2 requires Node >= 22.12.0 and the server runs Node 20.5.1, so `npm install` will refuse until Node is upgraded.** Then `git pull`, `npm install`, `npm start` (bot restart required); no `npm run deploy` (no command changed), no dashboard restart strictly needed (harmless if done). After the restart, run one /music join in #botspamtemp, then /music play a track — the bot should join and stay, and Staff Errors should show no new 4017 line. Caveats: the known 0.19.x receive-side DAVE issue (reconnect loops / no audio capture) does not apply here — the bot never receives audio (no `receiver` usage anywhere in `src/`), it only sends; and the canvas EBADENGINE warning (canvas wants Node >= 20.9.0) should clear with Node 22. If `git pull` conflicts on package.json/package-lock.json (seen before), run `git checkout -- package.json package-lock.json` then `git pull` again.

## [1.15.40] - 2026-11-16

### Fixed
- The voice WebSocket close code is now logged on every failed join, so the next /music join will say WHY the voice server closes the connection instead of only showing the 10s timeout (1.15.40). Live incident: /music join fails with "Could not join" (6th identical error in #botspamtemp, Nov 16 00:25 EST) — the 1.15.22 diagnostics proved the voice gateway sends HELLO (op 8) then closes the WebSocket while the bot is still Identifying, before Ready (op 2), so UDP is never attempted (Staff Errors rows #64–#72). Reading the installed @discordjs/voice 0.18.0 source (dist/index.js) pinned down why the code was invisible: Networking.onWsClose destroys the instance and emits 'close' WITH the code, and VoiceConnection.onNetworkingClose stores that code on the connection state ONLY for 4014 (Disconnected + closeCode) — every other code just flips the connection back to Signalling and the code is lost, which is why the stateChange stream shows connecting -> signalling and the timeout with no reason. Fix, all in `src/utils/musicQueue.js`: a new `describeVoiceCloseCode()` (lines 71–98) maps codes to human meanings, and a new `attachNetworkingCloseLogger()` (lines 106–117) is called from the existing connection `stateChange` handler (line 138) whenever a NEW Networking instance appears on the state — it attaches a one-time 'close' listener to that instance, which fires alongside the library's own `once` and logs `Voice WebSocket closed in #<channel> — close code <code> (<meaning>)` through the same errorLogger pipeline as the 1.15.20/1.15.22 voice diagnostics (warn level, guildId, commandName 'play', so it appears on the dashboard Staff Errors page like the existing voice rows). One listener per Networking instance by construction (the attach is guarded on `networking !== previousNetworking`): a rejoin creates a new instance and gets its own listener, and the old instance is destroyed without emitting 'close', so no listener leaks and no spurious line is logged on a normal teardown. The log line carries no token — a close code is just a number. No join behavior, timeout, or retry logic changed — diagnostics only. Verified by `tmp/verify-1.15.40.js` (18/18: the live 4006 incident replayed through the real musicQueue.js with a fake voice connection — exactly one close-code line with guild/channel/command context, warn level, no token, and the timeout row still logged after it; meaning table for 4004/1006/4014/4015 plus an unknown code; same instance across two stateChanges still logs once, a new instance on rejoin logs its own close, a stateChange with no close logs nothing; source check that the new block never reads a token value) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). The 1.15.39 suite (37/37) still passes. Server needs `git pull` + bot restart (required — the fix lives in the bot's music join path); no dashboard restart, no `npm run deploy`, no `npm install`. After the restart, run one /music join and read Staff Errors: the new line will name the close code — 4004/4006 means the server rejected the Identify, 1006 means the transport dropped with no close frame (network/middlebox), 4014 means the server told the bot not to reconnect, anything else is logged raw with its meaning.

## [1.15.39] - 2026-11-16

### Fixed
- Reaction-role mappings can finally all be saved — the 9 missing Choose Your Path roles were blocked by the emoji column's collation (1.15.39). Root cause, verified on a real MariaDB 10.11 server against the exact schema (not guessed): `reaction_roles.emoji` was `utf8mb4_unicode_ci` (UCA 4.0), under which every emoji added after Unicode 4.0 has the SAME collation weight, so the UNIQUE KEY `(guild_id, message_id, emoji)` rejects a second emoji for the same message with ER_DUP_ENTRY 1062 even though the emoji is different — measured: `'💻' = '🟢' = '🔵' = '🍄' = '🎵' = '🔔'` under `utf8mb4_unicode_ci` (all distinct under `utf8mb4_bin`), and the 11-row bulk add against the exact table stored exactly rows 1 (💻) and 6 (▶️ — a pre-4.0 geometric shape with a real DUCET weight, so it compares different) and failed the other 9 with `ERROR 1062 (23000): Duplicate entry ... for key 'uq_reaction_role'`, the exact live pattern. This also explains why the 1.15.37/1.15.38 reproductions missed it: their mock DBs used exact string equality, which is what the JS-side checks do — only the MySQL unique key compares with the column collation. Fix: the column is migrated to `utf8mb4_bin` (exact-byte comparison) on startup via a new `ensureReactionRolesEmojiCollation()` in `src/utils/database.js` `runMigrations()` (checks `INFORMATION_SCHEMA.COLUMNS.COLLATION_NAME`, ALTERs only when it is not already `utf8mb4_bin`, idempotent, warns-only on failure), and `sql/schema.sql` now creates it as `utf8mb4_bin` for fresh installs; no SQL for Ace to run by hand unless the migration warns (see below). The insert path also finally surfaces the real database error (1.15.39): new `db.queryDetailed()` in `src/utils/database.js` returns `{ rows, error }` instead of swallowing the error like `db.query()` does, `insertMappingRow()` in `src/utils/reactionRoles.js` uses it, logs the failure to the dashboard console with the SQL and parameters (`[reaction-roles] INSERT failed: ... — MySQL 1062 (ER_DUP_ENTRY): Duplicate entry ...`), and the API error now carries the diagnosable reason instead of only the generic "could not be saved" — and the dashboard add route (`src/dashboard.js`, single + bulk) records failed saves in the error log via `errorLogger.log`, so they now appear on the Staff Errors page (the live failures previously left no row there at all — the newest row predated the failure window). The 1.15.37 honest-reporting behavior is unchanged (a row is ok only if verifiably persisted; saved counts stay honest) and the 1.15.38 shared-read duplicate check, named rejections, and wrong-channel repair are untouched. Verified by `tmp/verify-1.15.39.js` (37/37: collation-faithful mock reproduces the live 2/9 split with the surfaced 1062 error and console log line, migration flips the collation on startup and is a no-op second time, post-fix bulk re-add of the 9 and bulk 11 from empty both save 11/11 with 11 buttons, exact-duplicate and role-change rejections, wrong-channel repair, same emoji on a different message, non-duplicate INSERT failure still 500s with the reason) and `tmp/fullstack-1.15.39.js` (21/21 through the real Express route: pre-migration single + bulk 9 fail with the surfaced 1062, the failed saves hit `INSERT INTO error_logs`, post-migration bulk saves all 9, list page shows all 11 role names with an "11 role(s)" header) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). The 1.15.33 suite (56/56), 1.15.34 suite (24/24), 1.15.35 suite (28/28), 1.15.36 suite (41/41), 1.15.37 suite (49/49), 1.15.38 suite (37/37) and full-stack 1.15.38 (14/14) all still pass; the 1.15.33 fake and the 1.15.38 full-stack fake gained a `queryDetailed` stub for the new API. Server needs `git pull` + dashboard restart (required — the restart runs the migration, which is the fix) + bot restart (also required this time — the bot process runs the same startup migration, and either process restarting applies it; restart both to be certain); no `npm run deploy`, no `npm install`. After the restart, re-add the 9 mappings from Settings → Reaction Roles; the dashboard console will print a `[db] Migration: reaction_roles.emoji collation utf8mb4_unicode_ci -> utf8mb4_bin` line on startup. If the migration warns instead (e.g. the MySQL user lacks ALTER permission), run this once yourself: `ALTER TABLE reaction_roles MODIFY emoji VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;` then restart the dashboard and re-add. Follow-up (not done): the bot slash command `/reactionroles-add` does its own INSERT with ON DUPLICATE KEY UPDATE via `db.query` and ignores the result — same silent-failure class on the command path; and `role_menu_items.emoji` has no unique key on emoji, so it is not affected the same way.

## [1.15.38] - 2026-11-15

### Fixed
- The reaction-role duplicate check now reads the same rows as the stored list (1.15.38). After 1.15.37, re-adding the 9 missing mappings to the Choose Your Path embed still failed with "That emoji is already mapped on this message." for all 9 — in bulk and in a single-add test — while the stored list showed only 2 mappings for that message, and the bot's own `/reactionroles list` confirmed the table holds exactly 2 rows for the whole guild, so no stored row could have matched the check. Two reproductions against the 1.15.37 code (a unit mock through the real `reactionRoles.js` with a 2-row store, and the real Express dashboard route with a stubbed DB seeded with the same 2 rows) both proved the repo code correct: the single add of 🟢 succeeded and a bulk re-add of the remaining 8 saved all 8. The live false duplicate therefore cannot come from any repo version's check — every version's check requires a stored row matching (guild, channel, message, emoji) — and the likely cause is a stale dashboard process serving older code: `/version` reads `package.json` via `require` inside the route handler, so showing 1.15.37 proves nothing about when the process started. Fix, in `src/utils/reactionRoles.js`: a new shared `listGuildMappings(guildId)` — the exact SELECT the dashboard list and `/reactionroles-list` use — and both the duplicate check in `validateMappingForInsert` and the follow-up lookup in `insertMappingRow` now read those rows and match in JS, so the check and the list cannot disagree by construction; the wrong-channel re-key repair is unchanged. Every duplicate rejection now names the matched mapping (`mapping #<id>, role <role_id>`) and logs the exact params (emoji code points included) via `console.error` `[reaction-roles] duplicate rejected:...`, so a recurrence is diagnosable from the dashboard console alone. `/version` also shows the dashboard process start time (`src/dashboard.js` + `dashboard/views/version.ejs`, typeof-guarded), so a stale process is visible on the page itself. Verified by `tmp/verify-1.15.38.js` (37/37: the contradiction case — 2 stored, single add of a 3rd emoji succeeds and no separately-scoped duplicate SELECT runs; the full 11-row incident end to end — bulk 11 → all persist → list shows 11 → refresh builds 11 buttons; re-add of the 9 from a 2-row store; exact-duplicate and role-change rejections named with the mapping id and the diagnostic log line; same emoji on a different message adds cleanly; wrong-channel repair and different-role rejection; failing INSERT still 500s; /version startedAt and source checks; plus the full-stack real-route test 14/14: single add 200, bulk 8 saved, 11 rows stored, true duplicate 400 with the named mapping, /version start time, list page showing all 11 role names with an "11 role(s)" header) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). The 1.15.33 suite (56/56), 1.15.34 suite (24/24), 1.15.35 suite (28/28), and 1.15.37 suite (49/49) all still pass; the 1.15.33 and 1.15.37 fake DBs were updated for the new query shape. Server needs `git pull` + dashboard restart (required — the fix lives in the dashboard add path, and the restart is itself the most likely cure: a stale dashboard process is the remaining explanation for the live false duplicate); bot restart is not strictly needed (the bot never calls the changed check/insert paths — its reaction-role commands use their own INSERTs and the unchanged `buildRows` path), but is harmless. No `npm run deploy`, no `npm install`. After the restart, re-add the 9 mappings from Settings → Reaction Roles; if any add still fails as a duplicate, the dashboard console will now print the exact matched mapping to paste back.

## [1.15.37] - 2026-11-15

### Fixed
- Bulk reaction-role add now verifies mappings actually persisted — it can no longer report success for rows that did not save (1.15.37). Live incident: an 11-mapping bulk add to the Choose Your Path embed reported "11 added" with every row ✅, but only 2 rows (💻 PC Warrior, ▶️ YouTube Creator — rows 1 and 6) were stored; Refresh re-applied only 2 buttons. Root cause, verified in code: `db.query()` in `src/utils/database.js` catches every error internally and returns null, so `insertMappingRow()` in `src/utils/reactionRoles.js` could never see an INSERT failure — its `ER_DUP_ENTRY` catch was dead code in production, and `addMappingsBatch()` marked rows `ok:true` even when the insert did not land. Same silent-swallow class as the 1.15.34 bulk-delete bug. Fix, all in `src/utils/reactionRoles.js`: `insertMappingRow()` now checks the OkPacket `affectedRows === 1` from the insert (mysql2's `execute` returns it and `db.query()` passes it through) and, on any other outcome, looks up what is actually stored for that (guild, message, emoji) and throws a clear error — 500 "could not be saved to the database — please try adding it again" when nothing is stored, 400 "already mapped" when it is; the single-add path shares `insertMappingRow`, so it is covered too. `addMappingsBatch()` now cross-checks after each refresh with `SELECT emoji FROM reaction_roles WHERE guild_id = ? AND message_id = ?` — a row is `ok:true` only if the refresh built a button for it and the stored read confirms it; a row missing from the stored read is marked failed ("did not save to the database") and an unreadable verification says "could not be confirmed", never `ok:true`. Good rows are never rolled back over a count mismatch — the failure is reported honestly instead. The bulk-add route's `saved` count is computed from the honest per-row results (`results.filter((r) => r.ok).length`), so it now equals the number of rows verifiably persisted. `sanitizeParams()` behavior from 1.15.34 is unchanged.
- The duplicate check and the stored list now read the same truth (1.15.37). After the incident, re-adding the 9 missing mappings failed with "0 added, 9 failed" — every row "That emoji is already mapped on this message." — while the stored list still showed only 2 mappings for that message. Traced cause: the four reads of `reaction_roles` used four different scopings — the duplicate check in `validateMappingForInsert` ignored `channel_id`, the list grouped by (channel, message) while its header count filtered by message only and its rows rendered flat with no per-group filter (and, since 1.15.35, rows show no message ID at all), the refresh count required `channel_id`, and `buildRows()` read by message only. The refresh re-applying only 2 buttons proves only 2 rows exist under that message ID, so the duplicate check that fired on the re-add must have matched rows stored under a different message — the three identical "Choose Your Path" embeds made two different message IDs easy to mix up in the add form, and nothing in the UI distinguished which message a mapping belonged to. Fix: the duplicate check is now scoped by guild + channel + message + emoji, exactly the rows the list groups by; `insertMappingRow()`'s follow-up lookup deliberately ignores channel so a row stored under the same message but a wrong channel is found — if the role matches, the stored `channel_id` is repaired with an `UPDATE` (re-key) and the add succeeds instead of blocking as a duplicate (a message lives in exactly one channel, so the re-key is always correct); a different role still 400s as already mapped. In the list, rows are now rendered grouped under their own (channel, message) header and the header count is the group's own row count (was message-only), so phantom rows surface under the message they actually belong to instead of being invisible. Verified by `tmp/verify-1.15.37.js` (47/47: the `db.query()` swallow reproduced, single-add 500s on failing and affectedRows-0 inserts, the 11-row incident reproduced as 2 ok / 9 failed with `saved` 2 and 2 buttons, happy-path 11/11, cross-check hidden and unreadable reads, the contradiction case — 2 stored, re-add the other 9 succeeds with all 11 persisted, phantom rows on another message still 400 as duplicates there but add cleanly to the new message, wrong-channel repair, exact-duplicate and role-change rejections, EJS grouping with per-group counts, route + source checks) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). The 1.15.33 suite (56/56), 1.15.34 suite (24/24), 1.15.35 suite (28/28), and 1.15.36 suite (41/41) all still pass; the 1.15.33 and 1.15.34 fake DBs were updated for the new SQL shapes (channel-scoped duplicate SELECT, lookup SELECT, repair UPDATE). No live MySQL in the sandbox, so the first real bulk add after pull is the live confirmation — and this time the dashboard will say so if a row does not save. Server needs `git pull` + dashboard restart (required — the fix lives in the dashboard add path); bot restart is not strictly needed (the bot never calls the changed insert/batch paths — its reaction-role commands use their own INSERTs and the unchanged `buildRows` path), but is harmless. No `npm run deploy`, no `npm install`.

## [1.15.36] - 2026-11-15

### Changed
- Reaction-role buttons now show the emoji and the role name (1.15.36). Each button previously read just the emoji; it now reads e.g. "💻 PC Warrior" — `emojiButton()` in `src/utils/reactionRoles.js` sets the label to the resolved role name (truncated to Discord's 80-character button-label limit) and keeps `setEmoji(emoji)`, so custom emoji work the same way (label = role name, emoji = the custom emoji). The custom ID stays exactly `rr:<roleId>` (the click handler depends on it), the 5-buttons-per-row chunking and the disabled-state logic in `buildRows()` are unchanged, and no database shape changed. Role names are resolved through the caller's context: bot commands (`/reactionroles-setup`, `/reactionroles-add`, `/reactionroles-remove`, `/reactionroles-toggle`) pass a guild-based resolver (`roleNameResolverFromGuild`, cache first, fetch-all fallback), and the dashboard's REST refreshes pass a REST resolver (`roleNameResolverFromRest`, one `GET /guilds/:id/roles` per refresh, cached) via a new `listGuildRoles` call on the dashboard's `reactionRolesDiscord()` adapter. If a name cannot be resolved, the button falls back to the role ID as its label — a refresh never fails over a name. Verified by `tmp/verify-1.15.36.js` (41/41: button label/emoji/customId for Unicode and custom emoji, ID fallback, 80-char truncation, 11 mappings → 3 rows of 5/5/1 with role-name labels and one role-list fetch, no-resolver/partial/throwing-resolver fallbacks, disabled state, guild resolver cache/fetch/unknown, refresh PATCH carrying all 11 new-style buttons, adapter without listGuildRoles still patches, gone message surfacing 404, EJS group headers, route + client source checks, all four bot callers) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). The 1.15.33 suite (56/56), 1.15.34 suite (24/24), and 1.15.35 suite (28/28) all still pass; two stale label assertions were updated to the new behavior with comments (1.15.33's single-remove PATCH check now expects the role-ID fallback label since its mock adapter has no role list, and 1.15.35's "message ID appears nowhere" check now scopes to mapping rows, since the new group header legitimately shows the message ID). Server needs `git pull` + dashboard restart AND bot restart — the dashboard restart picks up the Refresh action and the REST refreshes, the bot restart picks up the new-style buttons for the slash-command path; no `npm run deploy`, no `npm install`.

### Added
- "Refresh buttons" action on the dashboard Reaction Roles page (1.15.36). Each message group in the mappings list now has a Refresh buttons button (group header shows the channel name, message ID, and role count) backed by a new `POST /api/guilds/:id/reaction-roles/refresh` route (same `requireAuth` + `requireGuildAccess` gating, audit-logged as `reaction-role.refresh`). It re-patches that message's components from the current DB mappings using the same `buildRows()` path, so it works even when nothing changed — it just re-applies. That is also how the existing Choose Your Path embed gets the new-style buttons: open Settings → Reaction Roles and hit Refresh buttons on its message group. If the message is gone from Discord, the route answers 404 ("That message no longer exists in Discord — the mappings are still saved.") instead of failing silently; no mappings returns 404 as well. No live MySQL in the sandbox, so the first real Refresh click after pull is the live confirmation.

## [1.15.35] - 2026-11-15

### Changed
- Reaction-role mappings in the dashboard now display as channel name, role name, and emoji (1.15.35). Each row in Settings → Reaction Roles previously read `💻 → <@&333> · message 999`; it now reads `#choose-your-rank · PC Warrior · 💻` — the channel name and role name resolved from the live guild channel/role lists the page already loads (same `find(...)?.name || id` lookup pattern the ticket-panels table already uses in the same template), with fallbacks of `#<channel_id>` when the channel is gone and the raw role ID when the role is gone. Display-only change to `dashboard/views/settings.ejs`: the per-row Remove button, selection checkbox, Requirements line, select-all / Remove selected bulk controls, "No reaction-role mappings yet." empty state, and the add form are all untouched, and no API route, database shape, or Discord button rendering (`buildRows`/`emojiButton`) changed. Verified by `tmp/verify-1.15.35.js` (28/28: renders the real template with sample locals — rows show channel/role/emoji in the exact `#channel · Role · emoji` format, no `<@&` mention syntax or message ID in any display line, channel/role fallbacks, Remove button + checkbox + Requirements line still present per row, bulk controls and add form untouched, empty state) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). Server needs `git pull` + dashboard restart only — no bot restart, no `npm run deploy`, no `npm install`.

## [1.15.34] - 2026-11-15

### Fixed
- Bulk-remove reaction roles actually removes them now (1.15.34). Bug from 1.15.33: the bulk-delete route passed raw mysql2 rows (snake_case: `message_id`, `channel_id`) into `removeMappingsBatch()`, which read camelCase (`row.messageId`, `row.channelId`) — so the DELETE ran with `message_id = undefined`, mysql2 threw "Bind parameters must not contain undefined", `db.query()` swallowed it and warned once, and the route still returned `removed: N` with the dashboard toasting success while nothing was deleted. That swallowed error is almost certainly the `[db] Query failed` line from the live console. Fix: `removeMappingsBatch()` in `src/utils/reactionRoles.js` now normalizes each row at the top, accepting both snake_case (raw DB rows) and camelCase (already-normalized), so no caller can hit the mismatch again. The single-remove route (which already normalized explicitly) and the bulk-add path (route normalizes rows to camelCase before `addMappingsBatch`) are unchanged — verified by the 1.15.33 suite still passing 56/56.
- DB logging can no longer be broken by an undefined bind param (1.15.34). `query()` in `src/utils/database.js` now coerces any `undefined` param to SQL NULL before `pool.execute` (same for `withTransaction`'s `txQuery`), so no future caller can trip mysql2's undefined-bind throw; the once-only warning behavior is unchanged. `logCommand()` also coerces a missing identity to a sentinel (`'unknown'`) instead of passing it raw: `command_logs.user_id` / `command_name` are NOT NULL in the schema, so NULL was not an option — the row still lands and both counter upserts still run. The caller in `src/events/interactionCreate.js` now guards `interaction.user?.id ?? 'unknown'` / `interaction.user?.tag` / `effectiveName ?? 'unknown'` so it never passes undefined in the first place. Note: no proven live path for an undefined `userId`/`commandName` exists in `interactionCreate.js` (discord.js always provides both on received chat-input interactions) — the proven live cause of the pasted console error is the bulk-delete mismatch above; the logCommand hardening is defense in depth. Audit note: the other raw-row → helper passes in the dashboard (ticket repost, temp-role removal, streamer live-channel rename) all read snake_case fields correctly, and `setGuildSettings` / `errorLogger.insertDb` / `staff.audit` callers already guard or pass defined values — no other mismatches found. Verified by `tmp/verify-1.15.34.js` (24/24: mock pool throws mysql2's exact message on undefined; the old bulk-delete DELETE throws; `query()` sanitizes undefined → null; bulk delete with realistic snake_case rows actually deletes all 3 rows with per-message refresh; message-gone bulk delete still deletes and reports `messageGone`; mixed snake_case + camelCase rows both delete; single remove and bulk add unchanged; `logCommand` with undefined userId/commandName writes the row with sentinels and both upserts run; DM case writes with NULL guild/channel and `user_stats` under `DM`; happy-path params byte-identical; `withTransaction` sanitizes; a failing query still warns exactly once) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). No live MySQL in the sandbox, so the first real dashboard bulk remove after pull is the live confirmation. Server needs `git pull` + dashboard restart (required — that is what picks up the bulk-delete fix) + bot restart (for the `logCommand`/`query()` hardening to be live in the bot process; nothing breaks without it, do it whenever convenient) — no `npm run deploy`, no `npm install`.

## [1.15.33] - 2026-11-15

### Added
- Bulk-add reaction roles from the dashboard (1.15.33). The Reaction Roles tab's "Add a reaction role" form now has dynamic rows: an "Add another" button appends a full mapping row (channel picker, message ID, emoji picker/Unicode field, role picker — the same fetched guild data as the single form), each row removable, up to 25 rows at once. Submitting saves all rows in one request to the same POST route, which now also accepts `{ mappings: [...] }` while the single-mapping shape keeps working exactly as in 1.15.32 (same response shape). Every row gets the same validation as a single add (real text channel in the guild, message exists in that channel and was posted by the bot, custom emoji belongs to the guild, role exists and is not @everyone), plus duplicate rejection both against the DB and within the batch (same message + emoji twice in one submit). All rows are validated first, then the valid ones are saved; a bad row never blocks the others, and the form reports per-row results (saved / failed + reason for each row). A row whose button update fails is rolled back on its own, same as 1.15.32. Each affected message's buttons are refreshed exactly once (rows grouped by message, same buildRows() path), and each saved mapping is audit-logged (`reaction-role.add`) with the adding user's id. Implementation: `src/utils/reactionRoles.js` was refactored so the single add and the bulk add share validation/insert/refresh (`validateMappingForInsert`, `insertMappingRow`, `refreshMessageButtons`, new `addMappingsBatch`, with a shared context caching the guild emoji list and message fetches so a batch touching one message hits Discord once per message); the single add was reimplemented on those pieces with identical behavior. No `src/commands` or `src/events` files touched.
- Remove reaction roles from the dashboard (1.15.33). Every mapping row in the Reaction Roles list now has a Remove button behind a confirm dialog, backed by a new DELETE route (same `requireAuth` + `requireGuildAccess` gating as the add route) that deletes the row from `reaction_roles` and refreshes that message's buttons via REST using the same buildRows() path, so the removed button disappears from the message. If the message itself is already gone from Discord, the mapping is still deleted and the removal reports success; any other button-update failure is reported as a warning (the row is gone; the stale button clears on the message's next refresh). Each removal is audit-logged (`reaction-role.remove`) with the removing user's id, and deleting a nonexistent mapping returns 404 without touching anything.
- Bulk-remove reaction roles from the dashboard (1.15.33). Checkboxes on each mapping row, a select-all, and a "Remove selected" button behind a confirm dialog, backed by one bulk endpoint (same gating) accepting an array of mapping ids (at most 100): it deletes every listed mapping, refreshes each affected message's buttons once (grouped by message, same buildRows() path), audit-logs each removal (`reaction-role.remove`) with the removing user's id, and returns per-id results (removed / not-found). A mapping whose message is already gone from Discord is still deleted and reported removed. Single Remove and bulk add are unchanged by this. Verified by `tmp/verify-1.15.33.js` (56/56: bulk add of 3 mappings with exact INSERT shape and one PATCH per affected message, bad-row isolation with reasons, intra-batch and DB duplicates, PATCH-failure rollback of only the failed message's rows, missing-message rows, single add unchanged incl. rollback and duplicate cases, single remove incl. message-gone success and warning path, bulk remove incl. grouped refresh and message-gone rows, route gating and 404/not-found behavior, EJS rows/checkboxes/buttons, client submit and click handlers) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged), plus a live dashboard boot smoke test (`/` → 302, `/js/settings.js` → 200, signed-out settings page → 302). No live MySQL in the sandbox, so the first real dashboard add/remove after pull is the live confirmation. Server needs `git pull` + dashboard restart only — no bot restart (the button-click handler reads mappings from the DB per event), no `npm run deploy`, no `npm install`.

## [1.15.32] - 2026-11-15

### Added
- Add reaction-role mappings from the dashboard (1.15.32). The Reaction Roles tab (Settings → Reaction Roles) now has an "Add a reaction role" form alongside the existing mappings list: a channel picker (text channels only, fetched live from the guild), a message ID field, an emoji picker, and a role picker — all fetched from the real guild, nothing typed by hand as a raw ID. The emoji picker lists the server's custom emoji (fetched via the bot-token REST guild emoji list, the same call the Emojis tab already uses) alongside a Unicode emoji text field; the role picker lists the guild's actual roles (excluding @everyone). Server-side validation: channel must be a real text channel in the guild, message must exist in that channel and must have been posted by the bot (reaction buttons can only be added to the bot's own messages), custom emoji must belong to the guild, role must exist, and a duplicate (same message + emoji) is rejected with a clear message. Mappings save to the same `reaction_roles` table in the exact shape `/reactionroles-add` writes, and the message's buttons are refreshed immediately via REST using the same `buildRows()` the bot command uses — so a dashboard-added mapping works and looks identical to a command-added one. If Discord refuses the button update, the row is rolled back instead of leaving an orphan mapping. Every add is written to the staff audit log (`reaction-role.add`) with the adding user's id. Gating is `requireAuth` + `requireGuildAccess` (guild member with Manage Server), the same as the rest of the settings page. No bot restart is needed: the button-click handler reads mappings from the DB per event, so new mappings work the moment they are saved. No `src/commands` or `src/events` files touched; no delete action added (out of scope). Verified by `tmp/verify-1.15.32.js` (53/53: emoji input resolution incl. custom/animated/Unicode/flag cases, guild-emoji validation, happy-path adds for custom and Unicode emoji with the exact INSERT shape the command writes, duplicate/missing-message/foreign-message/foreign-emoji rejections with no insert, PATCH-failure rollback, `buildRows` chunking and disabled-state, route gating, form fields, client handler) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged), plus a live dashboard boot smoke test (`/` → 302, `/js/settings.js` → 200, signed-out settings page → 302). No live MySQL in the sandbox, so the first real dashboard add after pull is the live confirmation. Server needs `git pull` + dashboard restart only — no bot restart, no `npm run deploy`, no `npm install`.

## [1.15.31] - 2026-11-15

### Added
- Embed Creator for regular dashboard users (1.15.31). The staff-only Embed Creator from 1.15.26 is now also a per-server page for regular users: a new "📝 Embed Creator" tab in the guild settings sidebar (Settings → Embed Creator, right after 🧩 Embeds), at `/guilds/:id/embed-creator`. It is the same tool, not a copy: the form markup was extracted into a shared partial (`dashboard/views/partials/embed-creator-form.ejs`) and the client logic into shared `dashboard/public/js/embed-creator.js` (`AceBotEmbedCreator.init`), used by both the staff page and the per-server page — same fields (content, title, description, color, author, footer, thumbnail, image, up to 10 fields), same live Discord-style preview, same shared `buildEmbed()` validation, same send path (dashboard axios client + bot token, no second bot client), and every send is logged to the staff audit log (`embed.send`) with the sending user's id. The only differences are the picker: the staff page picks a server first and loads its channels via fetch, while the per-server page has a fixed guild and a server-rendered channel select (text channels only, sorted by position). Gating is `requireAuth` + `requireGuildAccess` — NOT `requireStaff`. What `requireGuildAccess` actually enforces (read in `src/dashboard.js`): the user must be a member of the guild AND hold Manage Server permission there (permission bit 0x20), and the bot must be in the guild. So this is usable by server managers/admins, NOT by every member — a regular member without Manage Server gets a 403, and the guild comes from the URL (`:id`), so a body-supplied guild id cannot redirect a send elsewhere. The channel is still re-verified server-side as a real text channel in that guild. No `src/commands` or `src/events` files touched; command counts unchanged.

### Fixed
- Embed Creator sends actually deliver the embed (1.15.31). Bug from 1.15.26, found while reusing the send path for the user version: `src/utils/embedBuilder.js` `buildEmbed()` returned `{ content, embed }` and the staff route posted that object as-is to Discord's create-message endpoint — but Discord only accepts `embeds` (an array) and silently drops a singular `embed` key, so 1.15.26's sends posted the plain content with no embed attached (or failed outright on a message with no content). `buildEmbed()` now returns `{ content, embeds: [embed] }` — the shape it always claimed to return ("the exact payload the dashboard route POSTs") — and the staff route's audit line was updated to match (`payload.embeds[0].title`, the only `payload.embed` reference in the codebase). Both routes post the builder's return value unchanged, so the fix covers staff and user sends at once. Validation is unchanged (same limits, same error messages). Verified by `tmp/verify-1.15.31.js` (41/41: user-route gating incl. the Manage Server requirement, same buildEmbed validation and send path as staff, audit with the sending user's id, staff routes still requireStaff, builder wire shape incl. a full build and the old-shape absence, partial renders for both pages, shared-JS reuse with no hardcoded staff URL and no direct Discord calls, and both pages' init calls) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged), plus a live dashboard boot smoke test (`/` → 302, `/js/embed-creator.js` → 200, signed-out `/guilds/:id/embed-creator` → 302 redirect to login). No live MySQL in the sandbox, so the first real user send after pull is the live confirmation. Server needs `git pull` + dashboard restart only — no bot restart, no `npm run deploy`, no `npm install`.

## [1.15.30] - 2026-11-15

### Fixed
- Snipe null-author crash (1.15.30). The live bot threw `TypeError: Cannot read properties of null (reading 'id')` at `src/utils/snipe.js:24` in `recordDelete`. Root cause: the guard `if (!message?.guild || message.author?.bot) return;` lets a null author through — when a deleted message was never cached, the `MessageDelete` handler's `message.fetch()` fails (the message is already gone from Discord) and the message stays partial with `author` null, so line 24's `message.author.id` dereference throws. Fix: return early when there is no author — `if (!message?.guild || !message.author || message.author.bot) return;` — applied to `recordDelete` and to `recordEdit` (same dereference of `oldMessage.author.id`, same partial-message exposure). No change to what is recorded for normal messages; deleted-message content stays memory-only and is never logged. Verified by `tmp/verify-1.15.30.js` (29/29: the old guard reproduced the TypeError on a null author for both functions; the fixed code skips null-author, bot-author, and no-guild messages without throwing and records nothing for them, still records normal authors with correct fields, and still ignores unchanged edits) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.
- Unknown interaction crash (1.15.30). The live bot threw `DiscordAPIError[10062]: Unknown interaction` from `src/events/interactionCreate.js:63` — the disabled-command reply `return interaction.reply({ embeds: [errorEmbed('Disabled', why)] });`, which sat OUTSIDE the try/catch that protects `command.execute`. If the `isCommandEnabled` lookup is slow, the interaction expires past Discord's 3-second window (or is otherwise already gone) and the reply throws as an uncaught exception. Fix: the reply is now awaited with `.catch(() => {})`, matching the guarded error reply already used in the catch block below — a dead interaction means there is nobody left to tell, so it can never throw out of the handler. The disabled message and toggle behavior are unchanged. The rest of the handler was audited: the autocomplete path is inside try/catch, the command-error reply/followUp already have `.catch`, and `sendToLogChannel` self-guards — no other unguarded interaction reply. Verified by `tmp/verify-1.15.30.js` (29/29: the old unguarded reply reproduced the 10062 throw; the fixed handler resolves with a 10062-rejecting reply, attempts the reply exactly once, attempts no followUp, and logs no error; healthy disabled replies still send the Disabled embed; the enabled path still executes commands and logs outcomes, and a throwing command is still caught and logged as a failure) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.

## [1.15.29] - 2026-11-15

### Fixed
- Auto-translate 429 rate limits (1.15.29). The live bot was logging `ERROR /translate Auto-translate failed: Translate endpoint returned 429` every few minutes because `src/utils/translate.js` called Google's free unofficial endpoint with no pacing at all. Four changes, no change to what gets translated, target languages, or reply content, and no API key or new dependency: (a) a minimum ~1s interval between translate calls (in-memory `lastCallAt`, so bursts don't hammer the endpoint); (b) retry with exponential backoff on 429 only — max 2 retries, 1s then 2s — while non-429 failures still throw immediately; (c) a per-guild 10-minute cooldown after a 429 (`cooldownUntilByGuild`), so a busy channel stops hitting the endpoint and logging on every message until it clears; (d) 429 failures now log at warn level instead of error (a rate limit is not a bug) — the thrown error carries `err.status = 429` and the `handleTranslateMessage` catch also matches `/429/` in the message, while non-429 failures still log at error and set no cooldown. Verified by `tmp/verify-1.15.29.js` (14/14: mocked fetch — 429, 429, 200 retries and succeeds with ~3s of backoff; persistent 429 throws with status 429 after exactly 3 calls; 500 does not retry; back-to-back calls are spaced ~1s; a 429 via `handleTranslateMessage` logs at warn and a second message in the same guild makes no fetch and logs nothing; another guild is unaffected by the cooldown; a 500 logs at error and sets no cooldown) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.
- Ephemeral deprecation warning (1.15.29). The live bot logged `(node) Warning: Supplying "ephemeral" for interaction response options is deprecated. Utilize flags instead.` All 74 remaining `ephemeral: true` sites in `src/` (the ones deliberately kept ephemeral by 1.15.7 — private data and per-click confirmations) were migrated to `flags: MessageFlags.Ephemeral`, with `MessageFlags` added to each file's discord.js import, across 29 files (`tmp/migrate-ephemeral-flags.py`, adapted from the 1.15.7 codemod; every site was hand-verified as an `interaction.reply` / `deferReply` option before running it). Which replies are ephemeral vs public is unchanged — only the mechanism. The only remaining mentions of the word `ephemeral` in `src/` are 4 code comments (poll.js, sticky-set.js, giveawayInteraction.js, reactionRoleInteraction.js), which are not code and were left as-is. Verified by `tmp/verify-1.15.29.js` (14/14: grep checks — zero `ephemeral:` in `src/`, exactly 74 `flags: MessageFlags.Ephemeral` sites, the 4 remaining mentions are exactly the allowlisted comments, every file using the flag imports `MessageFlags`; plus a full command-loader run: 38 top-level, 269 flat) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.

## [1.15.28] - 2026-11-15

### Added
- Ticket panel repost (1.15.28). 1.15.27 made the ticket button label configurable, but already-posted panel messages kept their old label because there was no refresh path — now there is one. Each panel row in the dashboard Tickets settings (Settings → Tickets → Ticket panels) has a Repost button next to Delete: behind a confirm dialog it deletes the old panel message and posts a fresh one in the SAME channel, built with the current settings through the shared `ticketPanelEmbed` / `ticketPanelRow` builders in `src/utils/tickets.js` (so the current custom button label from 1.15.27 and the panel description are picked up), updates the stored `message_id` in `ticket_panels`, and logs the repost to the staff audit log (`ticket.repost`). The dashboard's panel-creation route (`POST /api/guilds/:id/ticket-panels`) was refactored onto the same shared builders so create and repost can never drift. The new route is `POST /api/guilds/:id/ticket-panels/:panelId/repost` (`requireAuth` + `requireGuildAccess`; 404 for an unknown panel, 503 with the DB down, 502 if the new message can't be posted — the old message is already deleted in that case, so the 502 says so plainly). Dashboard-only: no `/ticket-panel` subcommand was added, so no `npm run deploy` is needed. One honest caveat: the default panel from `/ticket-setup` is not tracked in `ticket_panels` (no stored message id), so it has no Repost button — delete its message and re-run `/ticket-setup` to refresh it; the settings form says so. Verified by `tmp/verify-1.15.28.js` (26/26: route exists and is auth-gated, old message deleted, fresh panel built with the current stored label via the shared builders, stored message_id updated, audit logged, 404/502/no-stored-message edge cases, create route on the same builders, EJS button + hint, frontend confirm/post/refresh handler, and no report-button code — the report-button idea was corrected to repost mid-task and no report code was built or committed) and `check-deploy.js` (38 top-level, 269 flat, 0 problems — unchanged). Server needs `git pull` + dashboard restart only — no bot restart, no `npm run deploy`, no `npm install`.

## [1.15.27] - 2026-11-15

### Added
- Configurable ticket panel button label (1.15.27). The button members click to open a ticket is no longer hardcoded to "Create Ticket": a "Ticket button label" field in the dashboard Tickets settings (Settings → Tickets, same form as the ticket category/support role/log channel) lets staff set it per server. Stored in `guild_settings.ticket_button_label` (VARCHAR(80), added to `sql/schema.sql` for fresh installs and to the `MISSING_COLUMNS` self-heal in `src/utils/database.js` for existing installs — no manual SQL), surfaced as `ticketButtonLabel` in `src/utils/guildSettings.js` (DEFAULTS/COLUMNS/get/set, appended at the end of the positional lists so existing columns are untouched). Blank means the default "Create Ticket", so existing servers see no change until they edit it. Validation is shared in `src/utils/tickets.js` (`validateTicketButtonLabel`: trimmed, max 80 characters, empty allowed) and enforced server-side in the dashboard settings POST (`POST /api/guilds/:id/settings` returns 400 with a clear message over 80 chars). The stored label is used at every panel build site via `resolveTicketButtonLabel(settings)`: `/ticket-setup` (default panel) and `/ticket-panel create` (per-panel) in the bot, and the dashboard's panel-creation route (`POST /api/guilds/:id/ticket-panels`), which previously built the message payload inline with a hardcoded label. The panel embed's default description also interpolates the label ("Click **<label>** below…") so the text matches the button; a custom panel description is untouched. There is no panel refresh/repost path in the codebase, so already-posted panel messages keep their old label until re-posted — the settings form says so next to the field. Verified by `tmp/verify-1.15.27.js` (46/46: validation boundaries incl. exactly-80 vs 81 chars, resolve/default fallbacks, panel row + embed builders with custom and default labels, guildSettings save/load round-trip against a stubbed db layer incl. the COLUMNS/values positional parity guard, dashboard + command wiring, EJS field, self-heal + schema column, and no hardcoded label build site left) and `check-deploy.js` (38 top-level, 269 flat, 0 problems). Server needs `git pull` + dashboard restart (settings form + panel-creation route) + bot restart (panel builder + slash commands) — no `npm run deploy`, no `npm install`.

## [1.15.26] - 2026-11-15

### Added
- Dashboard Embed Creator (1.15.26). New "📝 Embed Creator" page in the Staff Area (`GET /staff/embed-creator`, `requireStaff` — owner + approved staff, the same gating as the other staff APIs; the broadcast page stays owner-only). A staff member picks a server, then a text channel from that server (`GET /api/staff/guilds/:id/channels` lists type-0 channels only, sorted by position), and composes an embed: optional plain content (max 2000), title (256), description (4096), color picker + hex field, author name + icon URL, footer text + icon URL, thumbnail URL, image URL, and up to 10 fields (name 256, value 1024, inline checkbox, add/remove rows). A live Discord-style preview sits next to the form and updates as you type, reusing the Streams preview's `.discord-preview` styles and rendering approach (same esc + `**bold**`/`[link](url)` pass, color bar, author line, fields, thumbnail, image, footer — plus new scoped rules for `.dp-author`, `.dp-thumb`, and `.dp-embed-body`); the preview sends nothing to Discord and says so. Send goes through `POST /api/staff/embed-creator` (requireStaff): the channel id is re-verified server-side as a real text channel in the chosen guild, the payload is built by a new shared `src/utils/embedBuilder.js` `buildEmbed()` that enforces Discord's limits server-side (title ≤256, description ≤4096, field name ≤256, field value ≤1024, fields ≤25, total ≤6000 chars, content ≤2000, image URLs must be http(s), and at least one of content/title/description/fields required) with a clear error message on the first problem, and the send itself reuses the dashboard's existing axios client + bot token (`discordApi.post('/channels/:id/messages')` — no second bot client). Every send is logged to the staff audit log (`embed.send`, with guild, message id, and title). On success the page confirms the channel name and clears the composed embed while keeping the server + channel selected so another embed can follow immediately. Verified by `tmp/verify-1.15.26.js` (67/67: valid full/minimal/content-only builds, every limit rejection, staff gating on all three routes, channel-is-text-channel check, all form fields + preview + nav link present, client logic capped at 10 fields with no direct Discord calls from the browser, Streams preview rules untouched, and no `src/commands` or `src/events` files changed) and `check-deploy.js` (38 top-level, 269 flat, 0 problems). Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.25] - 2026-11-15

### Fixed
- FAQ/autoresponder double replies (1.15.25). Root cause: three separate `MessageCreate` listeners can all reply to one message — `src/events/customCommands.js`, `src/events/faqResponder.js`, and `src/events/messageCreate.js` (which calls `src/utils/autoresponders.js` `handleMessage`). Each one checked the shared `isHandled(message.id)` marker BEFORE its async database lookup and only marked the message handled AFTER a match. Discord.js invokes all three listeners on the same event and each runs synchronously only until its first `await`, so all three passed the `isHandled` check before any of them had marked the message — a message matching two systems (e.g. an FAQ entry AND an autoresponder trigger, or a custom command AND an FAQ) got TWO replies. The marker as written only worked inside a single sequential chain, not across concurrent listeners. The event loader registers each file once, so this was not a double-registration bug. Fix: new atomic `tryClaim(messageId)` in `src/utils/messageHandled.js` — the check and the add are adjacent synchronous statements with no await between them, so the claim is atomic on Node's single thread (returns false if already claimed, true if this caller won). Each handler now claims synchronously immediately before its reply, after the match is found: `faqResponder.js` and `customCommands.js` (`if (!tryClaim(message.id)) return;`), `autoresponders.js` `handleMessage` (`if (!tryClaim(message.id)) return false;`). The early `isHandled` fast-path checks are kept. Also fixed the second double-reply path in `messageCreate.js`: the AI-chat block replied in the AI channel with NO handled check, so a message in the AI channel that also matched an autoresponder/FAQ/custom command got the auto-reply AND an AI answer — the AI reply is now skipped when `isHandled(message.id)` is true at that point (checked right before the AI call, after the autoresponder has run). No change to what any system matches, reply content, XP, automod, sticky, or translate behavior; the event loader was not restructured and the listeners were not merged. Verified by `tmp/verify-1.15.25.js` (30/30: the OLD check-then-mark logic reproduced the bug against the same mocks — 3 replies for a message matching all three systems, 2 for FAQ + autoresponder — while the fixed handlers give exactly one reply in every matching combination (FAQ + autoresponder, custom + FAQ, all three, custom + autoresponder, FAQ only, autoresponder only), zero when nothing matches, and the AI-channel cases (auto-reply with no AI call when an autoresponder matches, AI answer once when nothing matches); plus source checks that the claim sits immediately before each reply and the AI guard is in place) and `check-deploy.js` (38 top-level, 0 problems). Note: a second bot process running the same token would ALSO double every auto-reply — this code fix does not cover that case; if doubles persist after this lands, check `ps aux | grep node` for a stale bot process. Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.

## [1.15.24] - 2026-11-15

### Added
- Dashboard Streams live-announcement preview (1.15.24). Each streamer row now has a Preview button that shows exactly what Discord will display when that streamer goes live — the message content line plus the embed (platform color bar, title, description, inline Category/Viewers fields, thumbnail image, latest clip/video field, timestamp) rendered Discord-style in a panel under the streamers list, with a "Preview — nothing was sent to Discord" note and a Close button. Preview only: it never posts to Discord, sends any announcement, or touches the notify channel. The preview goes through the exact same code path as the real announcement: the embed is built by the shared `liveEmbed` in `src/utils/streamNotifier.js`, and the clip field now comes from a new shared `addClipField(embed, clip)` helper used by both the live notifier (`checkAllStreams`) and the preview route, so the preview cannot drift from the real message. New route `GET /api/guilds/:id/streamers/:streamerId/preview` (requireAuth + requireGuildAccess, row scoped by id + guild_id, 404 when not found, 503 when the DB is down) returns the embed JSON plus the content line with the ping role rendered as its name (e.g. `@Raven's Herald`), built from clearly-marked sample data (title "Test stream — preview only", game "Just Chatting", 123 viewers, sample clip) and the row's real platform + streamer name. The clip field appears only where the real notifier would ever add one — Twitch (latest clip) and YouTube (latest video) with clips enabled; Kick/Facebook/TikTok never get one, and the preview is honest about that. The sample thumbnail is a small SVG served by the dashboard itself (`/img/stream-preview-thumbnail.svg`) — a `data:` URI is not an option because discord.js only accepts http(s)/attachment image URLs, and `trust proxy` is already on so the URL's protocol is right behind nginx/Cloudflare. Verified by `tmp/verify-1.15.24.js` (40/40: preview route 200 with the exact content/embed for Twitch/YouTube/Kick rows, 404 for an unknown id and another guild's row, 503 with the DB down; the route's embed JSON is byte-identical to a direct `liveEmbed` + `addClipField` build with the same inputs; the handler source contains no send/checker/fetch call and the sample data is clearly fake; Streams table renders with its 1.15.23 classes, a Preview button per row, and the panel container; add/edit/delete/refresh/clip controls and the Staff Errors page verified unchanged) and a live dashboard boot in wizard mode (GET / → 302, GET /style.css → 200 serving the new preview rules, GET /app.js and /js/settings.js → 200, GET /img/stream-preview-thumbnail.svg → 200); `check-deploy.js` reports 38 top-level, 0 problems. No live MySQL was reachable in the sandbox, so the preview was verified against a mocked db layer, not a real database. Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.23] - 2026-11-15

### Fixed
- Dashboard streamer delete silently did nothing + Streams table layout (1.15.23). The DELETE `/api/guilds/:id/streamers/:streamerId` route already existed (since the initial commit) and the Remove button already called it — the break was elsewhere: `requireAuth` answered every signed-out request with a redirect to `/login`, and `fetch` follows that redirect as a GET, so a delete from an expired session got a 200 HTML login page back, `AceBot.del()` read it as success, the row vanished from the page with a "Streamer removed" toast, and the streamer came back on refresh. Fix: `requireAuth` now returns 401 JSON (`Not signed in — log in again.`) for `/api/*` requests while page routes keep the redirect to `/login`; the shared `AceBot` fetch helpers (`postJSON`/`getJSON`/`del`) now refuse any non-JSON 200 via a new `assertJson` guard, so an HTML page can never again read as a successful API call; and the streamers DELETE route is now honest about its result — 503 when the query itself fails, 404 `Streamer not found.` when nothing matched, 200 `{ok:true}` only when a row was actually deleted (still scoped by both id and guild_id). The delete handler also removes the row's hidden edit `<tr>`, which previously lingered in the DOM. Streams table gets the same treatment the Staff Errors table got in 1.15.14 (CSS/markup only): `table-layout: fixed` with a `<colgroup>` (live 26px, streamer 19%, platform 88px, announcements 14%, ping role 10%, live channel 10%, clips 52px, actions 190px) inside the shared `.table-scroll` wrapper so the table can never push the page wider; platform is now a badge (Twitch purple, YouTube red, Kick green, Facebook blue, TikTok cyan); streamer/announcement/ping-role/live-channel cells ellipsize with the full text in a `title` tooltip; rows are compact (6px padding, middle-aligned); the edit-row `colspan` is corrected 7 → 8. Verified by `tmp/verify-1.15.23.js` (43/43: DELETE handler exercised with a mocked db — matching row deletes with both id+guild params, missing row 404s, failed query 503s; requireAuth 401-JSON for /api/*, redirect kept for pages, next() when signed in; assertJson guard in all three fetch helpers; Streams table renders with the new classes/badges/tooltips and the add/edit/refresh/clip controls intact; Staff Errors table and its CSS verified unchanged) and a live dashboard boot in wizard mode (GET / → 302, GET /style.css → 200 serving the new rules, GET /app.js and /js/settings.js → 200); `check-deploy.js` reports 38 top-level, 0 problems. No live MySQL was reachable in the sandbox, so the delete was verified against a mocked db layer, not a real database. Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.22] - 2026-11-15

### Added
- Voice debug logging + connection error guard (1.15.22). Live diagnosis: `/music join` fails deterministically with the same pattern on every attempt, across two voice regions (US East → US Central), after killing duplicate bot processes, after forcing IPv4-first DNS, with outbound UDP proven working and GuildVoiceStates present. The 1.15.20 logs show signalling -> connecting -> connecting -> signalling (~30ms) -> 10s timeout stuck in signalling -> destroyed. Read against the installed `@discordjs/voice` source, the connecting->connecting transition is the networking advancing to Identifying (WS opened, identify sent) and the connecting->signalling 31ms later is `onNetworkingClose` with a non-4014 code — so the voice WebSocket OPENS, sends IDENTIFY, and dies ~30ms later, before any READY. What was still invisible: whether the server sent HELLO back (identify accepted) or nothing (identify rejected / network kill), and whether a networking error fired. Fix (musicQueue.js `createQueue` only, diagnostics only, no behavior change): `joinVoiceChannel` is now called with `debug: true`, and a `connection.on('debug')` handler logs each debug line at warn level to the error logs — incoming packets (`<< {...}`: HELLO op 8, READY op 2) and networking state changes. Outgoing packets (`>>`) are dropped outright: the identify carries the voice session token. Incoming packets carry no token (verified against the installed lib source: HELLO/READY contain heartbeat interval, ssrc, ip, port and modes only), and every line still passes through the 1.15.19 scrubText() inside errorLogger.log(); each line is capped at 500 chars so the logs don't balloon. Also a `connection.on('error')` handler: the connection re-emits networking errors as 'error', and an EventEmitter 'error' with no listener throws — currently nothing listened for it. The handler logs the error at error level with its `code` in the message (ECONNRESET/EPIPE/ETIMEDOUT), so a network RST is distinguishable from a clean server close (a clean close emits no error event at all). Same 10s timeout, same user-facing messages, same queue/destroy logic, same 1.15.20 stateChange logging. Verified by `tmp/verify-1.15.22.js` (16/16 mock cases: HELLO + READY debug lines logged at warn with packet content; ECONNRESET error logged at error with the code in the message and the stack attached; clean close logs no error entry, only the warn transition; long debug lines capped at prefix + 500 chars; outgoing identify line dropped and no logged entry contains the fake token or mentions a token at all; join success path unchanged and joinVoiceChannel called with debug:true) and `check-deploy.js` (38 top-level, 269 flat, 0 problems). How to read the next attempt's logs: HELLO present in the debug lines = identify accepted (close came later, likely network/UDP stage); no HELLO + no error event = identify rejected by the voice server (4004/4006, session/token problem); an error event with ECONNRESET/EPIPE = the network/middlebox killed the connection. Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.

## [1.15.21] - 2026-11-15

### Fixed
- Force IPv4-first DNS for the bot process (1.15.21). Live diagnosis: Ace's server has broken IPv6 DNS — `curl -6 https://discord.com` fails with exit 6 (could not resolve host) while `curl -4` returns HTTP/2 200 — and `/music join` fails deterministically: the voice connection reaches Connecting, the voice WebSocket opens then closes ~30ms later (connecting -> signalling), it sits in Signalling for the 10s timeout and is destroyed, identical across attempts including after killing two duplicate bot processes. Node's default DNS order is `verbatim` (OS order), so a Discord voice endpoint that resolves IPv6-first can hand the voice WebSocket an unreachable IPv6 address and die exactly like this, while the main gateway (which resolves IPv4-first) works fine. Fix (index.js only, first statement before any other require): `require('node:dns').setDefaultResultOrder('ipv4first')` with a comment explaining why. `src/shardManager.js` spawns repo-root `index.js` as the shard file, so the setting covers the sharded bot process; the dashboard is untouched (bot-only change). No new dependency, no other behavior change. Verified by `tmp/verify-1.15.21.js` (5/5: call present in index.js before the first discord.js require; fresh process reports default order `ipv4first` after the exact line from the file; `localhost` lookup returns IPv4 first) and `check-deploy.js` (38 top-level, 0 problems). Honest caveat: broken IPv6 DNS is proven; that it is the voice cause is not yet proven — the retry after this lands is the test. If voice still fails, the next step is the voice-region change. Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.

## [1.15.20] - 2026-11-15

### Added
- Voice-connection state diagnostics (1.15.20). Live report from Ace: `/music join` on 1.15.18 showed the bot in the voice channel for exactly ~10 seconds, then it left with the "Could not join" error and nothing in the console. 10s is exactly the `entersState(Ready, 10_000)` timeout — the gateway join works but the connection never reaches Ready, so the UDP handshake with Discord's voice servers never completes (likely environmental, e.g. outbound UDP blocked) — but the code logged nothing about where it stalled. Fix (musicQueue.js only, diagnostics only, no behavior change): `createQueue` now attaches a `connection.on('stateChange')` handler that logs every transition at warn level to the error logs (`Voice signalling -> connecting in #<channelId>`, etc., with guildId + commandName 'play'), including the disconnect reason name and close code on Disconnected (`reason=WebSocketClose, closeCode=4014`; reasons per @discordjs/voice: 0 WebSocketClose, 1 AdapterUnavailable, 2 EndpointRemoved, 3 Manual); the 10s timeout now logs `Voice join timed out after 10s — stuck in <status>` with the final connection status; and the existing "Voice connection not ready" log in `playNext` also names the stuck status. Status + reason codes only — `joinConfig.token` and the voice server endpoint token are never logged (the 1.15.19 scrubber is a backstop, not a reason to log secrets). Same 10s timeout, same user-facing messages, same queue/destroy logic. Verified by `tmp/verify-1.15.20.js` (18/18 mock cases: successful join logs signalling -> connecting -> ready at warn with no error; stuck-in-Connecting timeout logs the stuck status; Disconnected logs WebSocketClose + close code, Manual/EndpointRemoved/AdapterUnavailable reason names with no close code when absent; no logged entry contains the fake joinConfig token or mentions a token at all; playNext not-ready branch names the stuck status; successful play still posts Now playing once) and `check-deploy.js` (38 top-level, 269 flat, 0 problems). After this lands, the next `/music join` attempt records the exact stall point in /staff/errors: stuck in Connecting = UDP/firewall; instant Disconnected with a close code = gateway/permission. Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.

## [1.15.19] - 2026-11-15

### Fixed
- Error-log secret scrubbing (1.15.19). `redact()` only applied to the `context` field — `message` and `stack` were stored raw in the MySQL `error_logs` table and `logs/bot-errors.log`, so a secret embedded in an error message or stack trace (a URL carrying `?token=...`, an Authorization header in an HTTP error, a pasted token) would have landed in plain text. Nothing in the current call sites logs a secret today, so this closes the hole before it bites rather than cleaning up a leak. Fix (errorLogger.js only): `log()` now runs `message` and `stack` through a new `scrubText()` before the length caps — first every configured secret VALUE (bot token, Discord client secret, dashboard session secret, MySQL password, Twitch client secret, YouTube/Steam/OpenAI API keys, read lazily from config and used only as match strings, never logged; values under 8 chars are skipped), then tight shape patterns (Discord bot-token shape, `Authorization: Bearer/Basic` headers, `sk-`/`sk-proj-` keys, and `key=value` / `key: value` pairs including JSON and `%3D`-encoded params). Normal log content is untouched: YouTube URLs, Discord snowflake IDs, usernames/tags, channel names, and prose like "invalid token type" survive unchanged. The existing `context` redaction works as before, and the retry queue, file fallback, and purge behavior are untouched. Verified by `tmp/verify-1.15.19.js` (32/32: all eight configured fake values scrubbed from message/stack including raw pastes, Bearer/Basic/`?token=`/JSON/`%3D` cases, Discord-token and `sk-proj-` shapes, normal-content survival, context redaction intact, 4000/8000 caps intact, file line matches the returned entry), and `check-deploy.js` (38 top-level, 0 problems). This only affects NEW log entries — rows already in `error_logs` / `bot-errors.log` are NOT retroactively scrubbed; dashboard purge-all clears them. Server needs `git pull` + bot restart only — no `npm run deploy`, no `npm install`, no dashboard restart.

## [1.15.18] - 2026-11-15

### Fixed
- Music voice-join failure (1.15.18). `/music play <URL>` replied "Now playing" twice but the bot never joined the voice channel, so nothing was audible. Root cause: `createQueue()` called `joinVoiceChannel()` and never awaited `entersState(connection, VoiceConnectionStatus.Ready)` or checked Connect/Speak permissions, and `playNext()` only awaited the audio PLAYER reaching Playing — which it can do on a dead connection — before posting "Now playing" and counting the song. Fix (musicQueue.js): Connect + Speak are checked before joining (missing either returns a clear permission error, no queue created); the join awaits Ready with a 10s timeout and fails cleanly otherwise; `playNext()` gates the "Now playing" announcement and the songs-played count on the connection being Ready both before streaming and after the player starts; a join failure clears the phantom playing entry, posts a plain "Could not join the voice channel" error, and destroys the dead queue instead of trying the next track; and a mid-play disconnect now posts a "Left voice" message to the text channel instead of silently destroying the queue (silent when idle). `addTrack()` awaits the start, so a failed join is reported to the caller instead of a phantom "Now playing" — only a voice failure flips the result; a normal stream failure still returns added (the track was queued, it just couldn't play). The fix also covers the race where the connection drops mid-resolution and the Disconnected handler destroys the queue under `addTrack` (the queue-gone check returns the join error instead of crashing on a lost queue).

### Added
- New `/music join` subcommand (1.15.18). Joins the invoker's voice channel without playing anything, so a later `/music play` has somewhere to play. Reuses the same fixed join path (Connect + Speak check, await Ready, clear error on failure); replies "Joined #channel" only after Ready. If the bot is already in that channel it says so (no duplicate connection); if it is connected elsewhere it moves (same connection object reused, player stays subscribed). Same DJ rule as `/play` (open to everyone while djOnlySkip is on, the default). Counts: 269 commands, 38 top-level; `check-deploy.js` hardcoded expectations updated 266→267 chat children / 268→269 flat, and `tmp/verify-help.js` + help.js comments updated 268→269 (the help count itself is computed, not hardcoded). Verified by `tmp/verify-1.15.17.js` (36/36 mock cases: missing Connect/Speak, join timeout, dead connection, drop mid-resolution, successful play, stream-failure-not-join-failure, mid-play + idle disconnects, join success/perms/already/move/timeout, command file loads), `tmp/verify-help.js` (ALL HELP CHECKS PASSED — Music group now 21 lines across 3 pages), and `check-deploy.js` (38 top-level, 0 problems). A live Discord voice join cannot be tested from this sandbox, so the join paths are mock-verified, not live-verified. Server needs `git pull` + `npm run deploy` + bot restart — no `npm install`, no DB work, no dashboard restart.

## [1.15.17] - 2026-11-15

### Changed
- Header profile picture + Add to Server button (1.15.17). The top-right header now shows the signed-in user's real Discord profile picture (`https://cdn.discordapp.com/avatars/{user_id}/{avatar}.png?size=64`, built from the avatar hash already stored in the session at login — no session/auth changes) in a 28px circle with the same blurple ring as the sidebar server icon; users without a custom avatar get a blurple initial-letter circle instead, and a broken image swaps to the initial-letter fallback via `onerror` so a broken-image icon never shows. The "Add to Server" button is now compact (new `.btn-sm`: 5px 10px, 13px) and sits beside the "Vikings Hall Dashboard" brand at the top left instead of in the right-hand nav. Scope is the shared header partial only, so all pages pick it up — no route, auth, or bot changes. Verified by `tmp/verify-header-avatar.js` (27/27: CDN URL + onerror fallback, no-avatar initial fallback, logged-out state, button placement/size, CSS rules + balance, full home-page render, dashboard boot in wizard mode with GET / → 302 and GET /style.css → 200 serving the new rules) and `check-deploy.js` (38 top-level; the 2 reported count problems are the music agent's uncommitted `/music join` command — 269/267 vs the hardcoded 268/266 — not this change; no bot code was touched here). Code-verified, not screenshot-verified — no headless browser was available in the sandbox. Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.16] - 2026-11-15

### Changed
- Dashboard visual polish pass (1.15.16). Whole-dashboard CSS refresh, same dark + blurple identity, no new dependencies/images/fonts and no behavior or route changes (pure CSS plus minimal class hooks in the views). Cards & panels: subtler layered shadows with a faint top highlight, new `.card-block` utility for stacked content cards (changelog entries, wiki sections, confession/reaction-role cards) replacing repeated inline styles, first-heading margin reset inside cards. Buttons: keyboard `:focus-visible` rings, a press-down `:active` state, and matching hover glows for green/danger (the 1.15.12/1.15.14 disabled styling is untouched). Inputs: the form selector now covers `password`/`search`/`email`/`url`/`date`/`time` too — the setup wizard's password fields and the wiki search box were unstyled before this pass — plus placeholder color, disabled-input styling, blurple `accent-color` checkboxes, and a custom chevron on selects. Sidebar & header: active nav item gets a blurple left indicator, server icon gets a soft ring, header gets a subtle shadow and pill hover states on its links. Typography: section headings inside settings content get dividers (`h2` with a bottom border), tighter `h1` size on settings pages, list spacing, `strong` pops in muted text, and a blurple text-selection color. Tables (all pages): row hover highlight, compact 9px cell padding (errors table keeps its own tighter 1.15.14 padding). Micro-polish: thin dark scrollbars, toast shadow plus `.toast.warn`/`.toast.error` variants (setup page toasts now use classes instead of inline styles), toggle focus rings, and `.badge.ok`/`.badge.muted` variants; error-detail stack traces move from inline styles to a shared `.code-block` class. Stylesheet grew from ~7.5 KB to ~12.5 KB and stays dependency-free. Verified by `tmp/verify-dashboard-polish.js` (46/46: CSS balance/parse check, all new rules present, full EJS renders of home/staff/setup/version/docs plus a settings compile + general-module render, dashboard boot in wizard mode with GET / → 302 and GET /style.css → 200 serving the new rules) and `check-deploy.js` (38 top-level, 0 problems — the extra parent is the 1.15.15 sticky command; no bot code was touched here). Code-verified, not screenshot-verified — no headless browser was available in the sandbox. Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.15] - 2026-11-15

### Added
- Sticky messages (1.15.15). New `/sticky set <text> [channel]` and `/sticky remove [channel]` (Manage Messages only, new `sticky` parent — 268 commands, 38 top-level). One sticky per channel: setting a new one replaces the old (its message is deleted), and the sticky is re-posted at the bottom whenever a new message pushes it up. The re-stick only fires when the sticky is actually not the channel's last message (one fetch per message, only in channels that have one); a manually deleted sticky is re-posted on the next message, and missing Send/Manage Messages permission fails silently with a warn log instead of spamming the channel. The sticky is plain text exactly as typed (2000-char limit enforced by the option); the set confirmation is deferred first, then the sticky is posted, then the reply is edited, so the confirmation sits above the sticky and the sticky ends up last — no ephemeral flag (keeps the 1.15.7 keep-list intact). Storage is a new `sticky_messages` table (guild_id, channel_id, message_id, content, created_by, created_at; unique per channel) in `sql/schema.sql` plus the startup self-heal CREATE in `src/utils/database.js`, so existing installs get it on pull + restart with no manual SQL. One necessary deviation from the brief: /help's 25 groups are a static map capped by Discord's select-menu limit, so a brand-new parent is unreachable from /help unless it joins a group — `sticky` joins the Moderation group (its blurb now reads "Bans, timeouts, warnings, sticky & automod"); `tmp/verify-help.js` §7 (every parent in exactly one group) validates this. Verified by `tmp/verify-sticky.js` (53/53: load counts, router permission denial, set/set-replace/remove flows, re-stick/not-last/already-last/manually-deleted/no-permission cases, thread + cross-channel guards, schema + self-heal presence, help listing) plus `check-deploy.js` (38 top-level, 0 problems), `tmp/verify-help.js` (ALL HELP CHECKS PASSED), and `tmp/verify-ephemeral-removal.js` (ALL PASSED — also fixed two stale assertions in it: grouped-child count 261→263, and the help collector check now accepts the unified `(i)` filter from 1.15.8). The set-replace test caught a real bug: the old message id was read from the row object after the upsert had mutated it, so the old sticky was never deleted — the command now snapshots the old id before saving. Server needs `git pull` + `npm run deploy` + bot restart — no `npm install`, no DB work, no dashboard restart.

## [1.15.14] - 2026-11-15

### Fixed
- Staff Errors table layout on the dashboard (1.15.14). The `/staff/errors` table was unreadable at desktop widths: timestamps wrapped onto ~7 lines, messages were hard-cut at 120 chars mid-word, severity was plain grey text, the disabled "Purge selected" button looked identical to the active one, and the table forced a page-level horizontal scrollbar. Fix (CSS/markup only, no behavior change): the table now uses `table-layout: fixed` with a `<colgroup>` (checkbox 34px, ID 52px, Level 78px, Shard 52px, Command 15%, When 132px, Details 86px, Message takes the rest) inside an `overflow-x: auto` wrapper so the table can never push the page wider; timestamps render compact as `YYYY-MM-DD HH:MM` with the full timestamp in a `title` tooltip and never wrap; messages are no longer sliced in the template — the full text is in the cell and ellipsizes with the full text in a `title` tooltip, with the resolved ✅ kept as a separate visible element; rows are compact (6px padding) with all cells middle-aligned; Level is now a badge (red for error, amber for warn, blurple for info, neutral grey fallback); `:disabled` buttons are visibly greyed out (45% opacity, `not-allowed` cursor, no hover lift); and the Shard filter field is narrowed to 110px to match the Level dropdown. Verified by `tmp/verify-1.15.14.js` (25/25: EJS renders with sample rows + empty state, all new classes/attributes present, purge hooks and Details links intact) and a live dashboard boot in wizard mode (GET / → 302, GET /style.css → 200 serving the new rules); `check-deploy.js` reports 37 top-level, 0 problems. No headless browser was available in the sandbox, so this is code-verified, not screenshot-verified — column widths were checked arithmetically against the 758px content width (fixed columns 434px + Command 15% ≈ 114px, leaving ~210px for Message). Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.13] - 2026-11-15

### Fixed
- Music deploy crashed on Ace's server with `ERR_REQUIRE_ESM` (1.15.13). Root cause: 1.15.11 migrated YouTube extraction to `@distube/ytdl-core` v5, which is ESM-only, and `src/utils/youtube.js` used a static `require()` of it — Node v20.5.1 (Ace's server) does not allow `require()` of ES modules, so `npm run deploy` (and `npm start`) died at load time. The 1.15.11 verification missed it because the sandbox runs Node 24, where `require(esm)` is enabled by default. Fix: `youtube.js` now loads ytdl-core lazily with a dynamic `import()` on first use and caches the client (a failed load clears the cache so a later call can retry). The file still loads synchronously at require-time — no top-level await, no `require()` of the ESM package — and the exported surface (`search`, `videoInfo`, `stream`) and behavior are unchanged. No new dependency; no Node upgrade needed. Verified by `tmp/verify-1.15.13.js` (ALL CHECKS PASSED under `node --no-experimental-require-module`, which restores Node-20 behavior: plain `require()` of youtube.js succeeds, Seven Nation Army + Get Lucky stream real audio through the lazy import) and `check-deploy.js` under the same flag (37 top-level, 0 problems). Server needs `git pull` + `npm run deploy` + bot restart — no `npm install`, no DB work, no dashboard restart.

## [1.15.12] - 2026-11-15

### Added
- Error-log purge on the dashboard (1.15.12). The staff Errors page (`/staff/errors`) now has per-row checkboxes with a select-all toggle, a "🧹 Purge selected" button, and a "🗑️ Purge all error logs" button — both behind a `confirm()` step, staff-only (`requireStaff`). Purge selected deletes only the checked rows from the `error_logs` table and reports how many were deleted; the log file is untouched (it is append-only JSON lines with no per-row id to match against, so per-row file removal would be guesswork) and the page says so next to the buttons. Purge all deletes every row and truncates `logs/bot-errors.log`. One route serves both: `POST /api/staff/errors/purge` with `{ ids: [...] }` for selected, `{}` for all (an empty/invalid id list is a 400, never a silent purge-all). The purge logic lives in a shared `purgeErrorLogs()` in `src/utils/errorLogger.js`, so a future slash command can reuse it. Retry-queue trap, handled: the bot and dashboard run as separate processes with separate in-memory retry queues, so a dashboard purge cannot clear the bot's queue directly. Purge-all stamps a marker file (`logs/.error-logs-purged-at`) with the purge instant, and `flushQueue()` now drops any queued entry logged before the marker instead of re-inserting it — a purge can never be undone by a queued backfill, and no bot restart is needed for a complete purge. Entries logged after the purge are unaffected. Verified by `tmp/verify-1.15.12.js` (23/23: purge-all and purge-selected against a fake in-memory `error_logs` table with the real log/marker files, flushQueue drop/keep behavior, invalid-id safety, DB-down purge, EJS renders, dashboard boot with the purge route staff-gated over HTTP, check-deploy 0 problems). Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.11] - 2026-11-15

### Fixed
- Music playback was broken on every YouTube video (1.15.11). Root cause: play-dl 1.9.7 is unmaintained and its extraction no longer works against current YouTube — `video_info()` returns 22 formats but every one has `url`/`codec`/`container` undefined (only the itag is populated), so `stream_from_info()` feeds `undefined` to `new URL()` and throws `TypeError [ERR_INVALID_URL]: Invalid URL` (the exact stack trace Ace pasted from the live bot, at `musicQueue.js:74`). `video_info()` also intermittently fails with "socket hang up". Reproduced locally on Seven Nation Army + 2 controls; the failure is the extractor, not a voice-connection or ffmpeg problem. Fix: migrated YouTube search + streaming from play-dl to `@distube/ytdl-core` v5 (new dep, play-dl removed) behind a new `src/utils/youtube.js` adapter with the same small surface musicQueue.js used (`search`, `videoInfo`, `stream`), so the command interface, queue behavior, and error messages are unchanged. The adapter picks the highest-bitrate opus audio-only format (itag 251) for native WebmOpus playback, falling back to the highest-bitrate audio-only format (transcoded via ffmpeg) when no opus format exists, and tells the filter path the container to demux (`matroska` for webm). Verified by `tmp/verify-1.15.11.js` (3/3: Seven Nation Army, Never Gonna Give You Up, Get Lucky — search, videoInfo, and real audio bytes flowing through the adapter) and the full load (266 commands, 37 top-level, 0 problems). Server needs `git pull` + `npm install` (new dependency) + `npm run deploy` + bot restart.

## [1.15.10] - 2026-11-15

### Fixed
- Dashboard login was rejected by Discord with "invalid scope :offline" (1.15.10). Root cause: 1.15.4 added `offline` to the OAuth scope (`identify guilds offline`) on the theory it was needed for refresh tokens — Discord OAuth2 has no `offline` scope, so the authorize URL was rejected outright and nobody could log in. The scope is back to exactly `identify guilds` (the pre-1.15.4 value, confirmed from git history). The 1.15.4 refresh-token machinery is untouched: Discord returns a refresh token on the authorization-code exchange with no special scope needed, so `refreshAccessToken()`, the stored refresh token, renewal on expiry/401, and the "expired connection" notice all keep working. The two comments that credited the `offline` scope for refresh tokens are corrected, and `tmp/verify-session-store.js` now asserts the corrected scope (including a live check of the real /login redirect). Verified by `tmp/verify-1.15.10.js` (20/20: rebuilt authorize URL has scope exactly `identify guilds`, no `offline` anywhere, same client_id/redirect_uri/response_type=code as before; refresh flow intact) and `tmp/verify-session-store.js` (all checks pass). Dashboard boots and serves in wizard mode; bot load unchanged (266 commands, 37 top-level, 0 problems). Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.9] - 2026-11-15

### Fixed
- Dashboard `/servers` crash — `authExpired is not defined` (1.15.9). Root cause: the 1.15.4 template references `authExpired`, but a dashboard process started before 1.15.4 renders the new `home.ejs` from disk without passing it (EJS reads templates fresh per render). Fixed in depth: `home.ejs` now guards the reference (`typeof authExpired !== 'undefined' && authExpired`, the same defensive pattern the header partial already uses), so the template can never throw for a missing variable no matter which code renders it; and a middleware defaults `res.locals.authExpired = false` for every request (the explicit `authExpired: true` on the expired-connection branch is unchanged, so the 1.15.4 notice still shows). The two redundant `authExpired: false` passes were removed — the default covers them.
- Same audit found four more pages of the same class, all live: the Threads, Confessions, and Roles settings tabs threw "`threadOverrides` / `pendingConfessions` / `tempRoles` / `xpShopItems` is not defined" because the settings route declared those variables but never fetched them or passed them to the render. They are now fetched per module (thread-archive overrides, pending confessions, active temp roles via `getActiveTempRoles`, XP shop items via `getShopItems`) and passed to the render, so those tabs load with real data.
- Latent instance of the same pattern: `setup.ejs` referenced bare `botUsername`, which the GET `/setup/finish` render never passes (only reachable when `saved` is true, so it never fired). Now guarded with the same `typeof` check. A new audit script (`tmp/audit-template-locals.js`) now checks every dashboard view's bare references against every render of that view, `res.locals` defaults, and `typeof` guards — it reports clean. Verified by `tmp/verify-1.15.9.js` (21/21: home renders with `authExpired` absent, notice shown when true, empty/logged-out states; setup renders with `botUsername` absent; settings renders for the threads/confessions/roles modules; middleware present before all routes). Dashboard boots and serves in wizard mode; bot load unchanged (266 commands, 37 top-level, 0 problems). Dashboard restart only — no deploy, no bot restart, no npm install.

## [1.15.8] - 2026-11-15

### Changed
- Paginated /help (1.15.8) — the opening view now lists the 25 categories only (one line each: group name, short description, command count), instead of one giant list of all 266 commands. Picking a group shows its commands 10 per page, each line keeping its real path and description, with a "Page X/Y" indicator in the embed title. Group pages have ◀ Previous / Next ▶ buttons (disabled at the first/last page) and a "Back to categories" button, and the group select menu stays on group pages so users can switch groups without going back first. The invoker-only collector filter from 1.15.7 covers the menu and all new buttons; the reply stays public. No command content, names, or groupings changed. Verified by `tmp/verify-help.js` (full load: 266 commands, 37 top-level, 0 failures; check-deploy: 0 problems; navigation flow driven end-to-end with mock interactions).

## [1.15.7] - 2026-11-15

### Changed
- Public replies (1.15.7) — every slash-command reply, followUp, and deferReply is now PUBLIC (visible to everyone in the channel) instead of ephemeral. `ephemeral: true` was removed from 1,095 call sites across 272 files by a scripted codemod (`tmp/remove-ephemeral-codemod.py`); bare `deferReply({ ephemeral: true })` calls became `deferReply()`. This also removes the `ephemeral` deprecation warnings. Kept ephemeral in 74 audited sites only: replies showing private data (birthday DOB, verification/captcha flows, modmail, reports, personal bookmark/reminder lists, application submission, confessions, ticket ratings, owner-command output) and per-click confirmations that would spam the channel or spoil a game (giveaway/reaction-role/role-menu/RSVP/heist/suggestion-vote/wordle/daily-trivia). /help and /trivia are public now but their menu/buttons are invoker-only via a collector filter (non-invokers get Discord's "This interaction failed"). Verified by `tmp/verify-ephemeral-removal.js` (full load: 266 commands, 37 top-level, 0 failures; check-deploy: 0 problems). README and AGENTS.md conventions updated to the new default.

## [1.15.6] - 2026-11-15

### Changed
- Rebrand "Ace Bot" → "Vikings Hall" (1.15.6) — pure string rename, no behavior changes. The shared embed footer is now `Vikings Hall • /utility help` (the `/help` pointer was stale since the 1.15.0 consolidation — help is now `/utility help`), the help title is `🤖 Vikings Hall — Help`, suggestion and announcement footers, and the dashboard title/brand/footer/home/version/setup/docs pages all read "Vikings Hall (Dashboard)". README, the dashboard preview page, and the nginx config comments updated to match. The npm package name, repo name, config keys, and the bot's Discord account username are unchanged (the account name is a Developer Portal change, not code).

## [1.15.5] - 2026-11-15

### Fixed
- /help group listings (1.15.5) — every category showed "No commands in this group" after the 1.15.0 consolidation, because help looked up flat command names in client.commands, which now holds consolidated parents. Groups are now defined by parent (all 32 parents covered, merged into 25 categories to fit Discord's 25-option select-menu limit), each listing its real paths (`/mod ban`, `/mod warn add`, `/economy job set`, …) with descriptions. Standalone commands (giveaway, serverbackup, mediathreads) and the two message context-menu commands are listed under "Other" / "Giveaways" instead of being hidden. The opening embed now shows the real total of 266 commands (was 37, the parent count).

## [1.15.4] - 2026-11-15

### Changed
- Persistent dashboard logins (1.15.4) — login sessions are now stored in MySQL (`sessions` table, auto-created by express-mysql-session) instead of in-process MemoryStore, so users stay logged in across dashboard restarts. The login cookie is 30 days (was 24 hours) with `rolling: true`, so active users stay logged in. The new `src/utils/sessionStore.js` lazily picks its backend on first use: MySQL when the database is up, MemoryStore with a console warning when it isn't (the dashboard still boots; sessions just don't persist). The Discord OAuth flow now requests the `offline` scope, so the callback stores a refresh token alongside the access token; the server picker refreshes the access token on 401 (and proactively when it is known-expired) and retries once. If the refresh fails, the user stays logged in — the server picker shows a "Your Discord connection expired — log in again" notice instead of forcing a login, and per-server pages redirect to the picker instead of 500ing. Sessions from before 1.15.4 have no refresh token and take the notice path on their next guilds call. The setup wizard's one-time link is unchanged (the token is still single-use; only the resulting authorized session persists).

## [1.15.3] - 2026-11-15

### Changed
- Analytics leaderboards (1.15.3) — the "Top users by XP" and "Top users by commands used" tables on the dashboard analytics page now show "Name (ID)" instead of literal `<@user_id>` mention text, which the browser rendered as plain text, not a mention. Both lists are resolved with a single `resolveUserLabels` call (same helper as the staff list in 1.15.1; de-duplicated, unresolvable IDs fall back to "ID (unknown user)"). Top channels and daily stats are untouched.

## [1.15.2] - 2026-11-15

### Fixed
- Auto-translate crash (1.15.2) — `settings.channels.includes is not a function` on every message when translate was enabled. The `channels_json` column is MySQL JSON, so mysql2 already returns a parsed value, but the reader ran `JSON.parse` on it anyway: a correct array coerced to `"123,456"`, threw, and silently fell back to `[]` (auto-translate never matched), while a bare stored value came back as a number and `.includes` threw. `getTranslateSettings` now normalizes every shape to an array of string channel IDs (parsed array, JSON string, bare number/string, object, null/invalid → `[]`); bare numeric strings are never JSON-parsed, so snowflake IDs past 2^53 keep full precision. `saveTranslateSettings` normalizes before writing, so a bad shape can never be stored again. No schema change.
- Deprecation warnings (1.15.2) — replaced `fetchReply: true` with `withResponse: true` in the only three call sites (`/ping`, `/help`, `/trivia`), reading the sent message from `response.resource.message`. No behavior change. The `ephemeral` deprecation (1,171 sites) is a separate sweep and is untouched.

## [1.15.1] - 2026-11-15

### Changed
- Staff management page (1.15.1) — /staff/manage rows now show names as well as IDs: the staff member column shows "Name (ID)" and the added-by column shows "Name (ID)" of whoever added them, instead of raw IDs only. Names resolve via the bot REST API (GET /users/{id}; the dashboard is a separate process with no discord.js client), de-duplicated per page render. Unresolvable IDs fall back to "ID (unknown user)" and never crash the page; rows with a NULL added_by (added outside the dashboard) show "System / config". No schema change — staff_users is untouched.

## [1.15.0] - 2026-11-15

### Changed
- Consolidated all 266 slash commands into 37 top-level commands (1.15.0, BREAKING CHANGE — every command name users type changes). Discord caps an app at 100 top-level CHAT_INPUT commands per scope, and single-command deploy failed on command #101 with error 30032, so the 266 flat commands are now grouped by folder into subcommands: one parent per folder (e.g. /ban → /mod ban, /play → /music play, /ticket-setup → /ticket setup), utility split into /utility (21) and /tools (25). Children that already define subcommands became subcommand groups (e.g. /mod warn add, /economy job set). serverbackup, giveaway, and mediathreads stay standalone, as do the two message context-menu commands. The 266 command files were not edited — grouping happens in the new loader src/handlers/consolidate.js at the JSON level, and a parent router looks up the original child module. Permissions are preserved: parents with uniform permissions carry them (/custom, /faq, /starboard, /welcome), and mixed parents enforce each child's original permission at runtime. Feature toggles, mod logging, and command logging keep using flat child names. Autocomplete is now routed too (previously nothing handled it, so /economy job autocomplete was dead). A bulk deploy replaces the whole command list, so the old flat names disappear and the new grouped ones appear.

## [1.14.17] - 2026-11-15

### Fixed
- Deploy single-mode reporting (1.14.17) — a failure in `DEPLOY_MODE=single` used to blame `commands[0]` instead of the command that actually failed; it now names the failing command and how many registered before it. Bulk mode also warns that a bulk deploy replaces the whole list and would remove commands previously registered one-at-a-time.

## [1.14.16] - 2026-11-15

### Fixed
- Leveling SQL crash (1.14.16) — `Unknown column 'messages' in 'field list'`: the leveling code counts every message in `user_levels.messages`, but that column was only ever added by an ALTER note in `sql/schema.sql` — the CREATE TABLE never had it, so even a fresh install was missing it. An audit found 5 such columns; all 5 are now in the CREATE TABLEs (`user_levels.messages`, `user_levels.prestige`, `tickets.panel_id`, `giveaways.bonus_role_id`/`bonus_entries`, `polls.final_counts`), and the bot now self-heals on startup: `initDatabase()` checks INFORMATION_SCHEMA and adds any missing column (plus recreates the `autoresponders` table if the wizard ran before the `trigger` fix), so existing installs are fixed by restarting — no manual SQL needed.

## [1.14.15] - 2026-11-15

### Changed
- Deploy limit (1.14.15) — `npm run deploy` now caps at 100 commands by default (Discord rejects a bulk request much above that, and 100 is the per-scope command cap). The script logs every skipped command by name so it is clear what is not registered. Override with `DEPLOY_LIMIT=0` (no limit) or another number, e.g. `DEPLOY_LIMIT=129 npm run deploy`.

## [1.14.14] - 2026-11-15

### Fixed
- Deploy bisect (1.14.14) — 50 commands deploy fine, 100 deploy fine, 130 fail, so the wall is between 100 and 130 commands in one bulk request, not any command's fields. Added `DEPLOY_MODE=single` to the deploy script: registers commands one at a time (POST each, Discord upserts by name), bypassing the per-request bulk array limit. It still counts toward Discord's 200 new-command creates per day and the 100 CHAT_INPUT per scope, and it stops at the first failure naming the command. Next test: `DEPLOY_LIMIT=129 npm run deploy` — if 129 works, the app cap is not 100 and single-mode can register all 266; if it fails with error 30032, the 100-command cap is real and consolidation into subcommand groups is required.

## [1.14.13] - 2026-11-15

### Fixed
- Deploy still failing with the same `0[BASE_TYPE_MAX_LENGTH]: Must be 130 or fewer in length` after 1.14.12 — the two option-ordering fixes did not change the error, and a full local validation of the payload (every description ≤97 chars, names, options ≤25, choices ≤25, no duplicates, no ordering issues) finds nothing over any documented limit, so the cause is not a command field. The deploy script now prints the raw Discord error and the exact command at index 0 of the sent array, and supports `DEPLOY_LIMIT`/`DEPLOY_OFFSET` to bisect (e.g. `DEPLOY_LIMIT=50 npm run deploy`): if a 50-command slice deploys cleanly, the payload fields are fine and the wall is the request size/count (266 commands vs Discord's 100 global CHAT_INPUT cap); if the slice still fails, the printed index-0 command names the culprit.

## [1.14.12] - 2026-11-15

### Fixed
- Autoresponder SQL crash (1.14.12) — `trigger` is a reserved word in MySQL, so every autoresponder query failed with a syntax error near 'trigger' (and the wizard's auto-run had swallowed the matching CREATE TABLE failure, so the table may not exist yet). The column and all queries now use backticks: `` `trigger` `` in `sql/schema.sql`, `src/commands/utility/autoresponder.js` (INSERT/DELETE/UPDATE) and `src/utils/autoresponders.js` (ORDER BY). If the table is missing, re-run the `autoresponders` CREATE TABLE from `sql/schema.sql`.
- Deploy failures (1.14.12) — two commands had a required option after an optional one, which Discord rejects: `/invite-reset` (`confirm` after `user`) and `/reactionroles-setup` (`title` after `channel`). Required options now come first in both. Added a pre-flight checker (`check-deploy.js`, run with `node check-deploy.js`) and full Discord error output on deploy failure.
- Known deploy limit (1.14.12) — the bot now has 264 slash commands, but Discord allows at most 100 global CHAT_INPUT commands per app, so a global deploy cannot register all of them. Consolidating related commands into subcommand groups is the real fix and is still to be done.

## [1.14.11] - 2026-11-15

### Fixed
- Startup warning (1.14.11) — silenced the `ready` DeprecationWarning: `index.js` listened for the literal `'ready'` client event, which discord.js renamed to `clientReady` (it stops working entirely in v15). Now listens for `Events.ClientReady`. Note: `shard.on('ready')` in `shardManager.js` is intentionally untouched — that is the shard-process event, not the client event.

## [1.14.10] - 2026-11-15

### Fixed
- Setup wizard (1.14.10) — the finish page was unreachable: the `/setup/:step` routes were registered before `/setup/finish`, so Express matched "finish" as a step name, failed to parse it as a number, and bounced the user back to step 1. The finish routes now register first, so step 8 actually reaches the review page and its Save button.

## [1.14.9] - 2026-11-15

### Fixed
- Setup wizard (1.14.9) — step 8 "Review & finish" rendered an empty page with no finish button. The template only shows the review table and "Save config & finish" button on GET /setup/finish, but the wizard sent users to /setup/8, which has no matching template branch. Step 8 now redirects to /setup/finish.

## [1.14.8] - 2026-11-15

### Fixed
- Setup wizard (1.14.8) — removed the setup-only rate limit (10 requests per 15 minutes). It counted every step load and submit, so normal setup use tripped "Too many setup attempts" — including on the MySQL step. The wizard is still gated by its one-time setup token, and the dashboard's general limit (300 requests per 15 minutes) still applies.

## [1.14.7] - 2026-11-15

### Fixed
- Setup wizard (1.14.7) — step forms submitted via `fetch` with `FormData` (multipart), but the server only parses URL-encoded/JSON bodies, so `req.body` arrived empty and every step failed with "required" even when the fields were filled. Steps now submit as URL-encoded. Also fixed the misleading "Step saved" toast firing on failed steps — it only shows when the step actually saved.

## [1.14.6] - 2026-11-15

### Added
- Safety status (1.14.6) — admin-only `/safety-status` shows the server's whole protection state in one read-only embed: Automod + antispam state, content-filter rule counts, member-logging setup, autoresponder count, reaction-role mappings, stream watchers, and Automod actions in the last 24h broken down by action.

## [1.14.5] - 2026-11-15

### Added
- Content filter (1.14.5) — admin-only `/content-filter add|remove|list` blocks words (word-boundary match) and harmful-link domains (hostname + subdomains), each rule with its own action (`delete`/`warn`/`timeout`/`delete_warn`/`delete_timeout`) and severity (`low`/`medium`/`high`) in the new `content_filter_rules` table. Enforced in Automod after the spam detectors, before the legacy banned-words list. No built-in word list ships with the bot — each server defines its own entries. This merges the harmful-content filtering and keyword-protection asks into one system instead of two overlapping lists.

## [1.14.4] - 2026-11-15

### Added
- Antispam detectors (1.14.4) — admin-only `/antispam` adds duplicate-message (same text 3× in 60s, default), ALL-CAPS (70%+ uppercase over 10+ letters, defaults), mention-spam (max 5 mentions, default), and link-count (max links per message, off by default) detection on top of Automod's rate limit. Each detector has its own toggle and thresholds, sharing one `antispam_action` (new columns on `automod_settings`); running `/antispam` with no options shows the current settings. Detectors are pure functions (`detectDuplicate` / `detectCaps` / `countMentions` / `countLinks`) exported from `src/utils/automod.js`.

## [1.14.3] - 2026-11-15

### Added
- Autoresponder (1.14.3) — admin-only `/autoresponder add <trigger> <response> [match] | remove | toggle | list` (`autoresponders` table). Fires when a phrase appears anywhere in a message (`contains`, default) or only when the whole message is the trigger (`exact`) — different from `/custom-add`, which only fires on a single trigger word at the start. Replies run after Automod in `messageCreate` and respect the shared "handled" marker, so a message gets at most one auto reply.

## [1.14.2] - 2026-11-15

### Added
- Member + moderation logging (1.14.2) — admin-only `/logging setup <channel> [joins] [leaves] [bans] [kicks] [timeouts] [roles]` and `/logging status` (`logging_settings` table). Logs joins, leaves, bans/unbans, kicks (told apart from leaves via the audit log — needs View Audit Log), timeouts, and role changes to one log channel. Message deletes/edits stay on the modlog and Automod actions on the Automod log channel.

## [1.14.1] - 2026-11-15

### Added
- Reaction-role pause/resume (1.14.1) — admin-only `/reactionroles-toggle <message_id> <enabled>` pauses or resumes all buttons on one reaction-role message (`reaction_roles.enabled` column). While paused the buttons render disabled and stale clicks get an ephemeral refusal; mappings and requirements are untouched.

## [1.14.0] - 2026-11-15

### Added
- Stream check (1.14.0) — admin-only `/stream-check <platform> <channel>` forces an immediate live check for a watched streamer instead of waiting for the next poll interval. A fresh offline → live transition posts the announcement to the notify channel (embed + latest clip/video, same as the poller); an already-live streamer reports its status without a duplicate post. TikTok/Facebook return the manual-only note — there is no public live API for them, and the bot does not fake one with scraping.

## [1.13.15] - 2026-11-13

### Added
- Emoji steal (1.13.15) — `/steal-emoji <emoji> [name]` copies a custom emoji from another server (or an image URL) into this server, with an optional new name. Requires Manage Emojis; same validation as `/emoji-add` (PNG/JPG/GIF under 256KB, name 2–32 letters/numbers/underscores, emoji slot limit checked first) and logged to `emoji_logs`.

## [1.13.14] - 2026-11-13

### Added
- Temp VC setup command (1.13.14) — admin-only `/tempvc-setup` configures temporary voice channels in Discord (create channel, optional category, on/off) instead of only via the dashboard. Saves the existing `tempvcCreateChannelId` / `tempvcCategoryId` settings; disabling clears the create channel (there is no separate enabled flag).

## [1.13.13] - 2026-11-13

### Added
- Translate context menu (1.13.13) — a "Translate message" message context menu command translates any message into the server's configured auto-translate target language (English by default) and replies ephemerally with the original text and the translation. Uses the same free, no-key Google translate helper as `/translate`; messages already in the target language (or with no text) get a clear ephemeral note instead.

## [1.13.12] - 2026-11-13

### Added
- Weather home location (1.13.12) — `/weather-home set <location>` / `clear` / `view` saves a personal home location per user per server (`user_weather` table). `/weather` with no location now uses your home location first, then the server default from `/weather-set`.

## [1.13.11] - 2026-11-13

### Added
- Custom color roles (1.13.11) — `/color custom <hex>` sets any `#RRGGBB` color: it creates (or recolors) a personal color role named `color-<your user id>`, positioned below the bot's highest role, and wears it like any other color role — one color at a time, so your old color role comes off. Your personal role shows in `/color list`, and `/color remove` deletes it entirely instead of leaving a dead role behind. Personal roles are tracked in the `user_color_roles` table.

## [1.13.10] - 2026-11-13

### Added
- Role shop (1.13.10) — `/roleshop list` shows roles for sale with prices; `/roleshop buy <role>` spends wallet coins for a one-time purchase (refused if you already have the role or already bought it once). `/roleshop add <role> <price>` and `/roleshop remove <role>` are admin-only. The role must sit below the bot's highest role, and it is granted before any coins are taken so a failed grant never charges you; if the purchase record cannot be written, the charge is refunded and the role removed. Listings in `roleshop_items`, purchases in `roleshop_purchases`.

## [1.13.9] - 2026-11-13

### Added
- Daily quests (1.13.9) — `/quest list` shows today's 5 quests with done/claimed state; `/quest claim [quest]` claims one by ID, or all completed ones if omitted. Quests: claim `/daily`, work a shift, use 5 slash commands, spend 10 minutes in voice, play a casino game — each verified at claim time from tables the bot already writes, and each paying coins + XP (50–100 coins, 20–30 XP). One claim per quest per day, tracked in the `user_quests` table.

## [1.13.8] - 2026-11-13

### Added
- Social actions (1.13.8) — `/ship @user [@user2]` (second user defaults to you) gives a deterministic compatibility % — same pair, same score every time (FNV-1a hash of the two user IDs) — as a public embed with a percentage bar and a playful label. `/hug`, `/kiss`, and `/slap @user [message]` fetch a GIF from the free, no-key nekos.best API and post it as a public embed naming actor and target; if the GIF service is down you get a clear error embed instead of a crash. No database use.

## [1.13.7] - 2026-11-13

### Added
- Confessions setup command (1.13.7) — admin-only `/confess-setup` sets the confessions channel, whether staff approval is required (default true), and whether confessions are enabled (default true), and replies with the current setup. Previously these settings could only be changed on the dashboard. Saves via the existing `confessionsEnabled` / `confessionsChannelId` / `confessionsRequireApproval` settings; `/confess` itself (modal submission, approval queue) is unchanged.

## [1.13.6] - 2026-11-13

### Added
- Counting leaderboard (1.13.6) — `/counting-leaderboard` shows the current count, the highest count, and the top 10 counters by correct counts. Per-user correct counts are now tracked on every valid count in the `counting_counts` table (counts start at 0 for everyone — no backfill from past counting history). The counting rules themselves are unchanged.

## [1.13.5] - 2026-11-13

### Added
- Birthday today/next (1.13.5) — `/birthday today` lists members with a birthday today, and `/birthday next` shows the next upcoming birthday in the server and how many days away it is. Reuses the existing `birthdays` table and the Feb 29 handling from the daily checker; set/remove/list, setup, and the birthday role are unchanged.

## [1.13.4] - 2026-11-13

### Added
- Channel lockdown (1.13.4) — `/lockdown lock [channel] [reason]` (moderators, Manage Channels) locks a channel so @everyone cannot send messages — the previous @everyone overwrite is stored and restored exactly on `/lockdown release`, which posts a public unlock notice; `/lockdown status` lists currently locked channels. Lock state lives in the `lockdowns` table. Separate from the anti-nuke system's automatic lockdown action.

## [1.13.3] - 2026-11-13

### Added
- Verify from anywhere (1.13.3) — `/verify` lets a member verify without finding the panel: it reports if they are already verified, otherwise sends them a working Verify button (captcha mode opens the math-question modal, same as the panel), or points them to `/verify-setup` if verification is not enabled. Reuses the existing verification gate and `verificationInteraction` handler; no new table.

## [1.13.2] - 2026-11-13

### Added
- User reports (1.13.2) — `/report submit @user <reason> [evidence]` files a report with the moderators: it is stored in the `reports` table and posted as an embed to the modlog channel configured with `/modlog-setup` (falling back to the core log channel). `/report list` (Manage Messages) shows open reports. Self-reports and bot reports are refused.

## [1.13.1] - 2026-11-13

### Added
- AFK list (1.13.1) — `/afk-list` shows an ephemeral embed of everyone currently AFK in the server, with their reason and how long they have been away. Reads the existing `afk_users` table written by `/afk`; the mention notices, auto-clear on return, and nickname prefix are unchanged.

## [1.13.0] - 2026-11-13

### Added
- Reminder management (1.13.0) — `/remind` with `set`, `list`, and `cancel` subcommands: set a personal reminder (same time formats as `/remindme`), list your pending reminders with IDs and relative due times, or cancel one of your own pending reminders. Delivery still goes through the existing 1-minute scheduler loop (DM, falling back to the channel where it was set); reuses the `reminders` table, no new table.

## [1.12.6] - 2026-11-13

### Added
- Economy robbery (1.12.6) — `/rob @user` steals from another member's **wallet** (never the bank) at a flat 35% success chance; success takes 10–30% of the victim's wallet (min 10, max 1,000 coins), failure costs the robber a fine of up to 100 coins paid to the victim, capped at what the robber can afford (never a debt). Cooldowns: 30 minutes after a success, 1 hour after a failure (`rob_attempts` table). Guards: no robbing bots or yourself, victim needs 50+ wallet coins; the victim gets a DM when possible. Per-server toggle (`guild_settings.robbery_enabled`, default on) plus a recent-robs list on the dashboard Economy tab. Logged as `rob_win` / `rob_loss` / `rob_fine` in `economy_transactions`.

## [1.12.5] - 2026-11-13

### Added
- New-member link block (1.12.5) — members who joined less than N days ago (default 7) cannot post links: the message is deleted, they get a warning that deletes itself after 10 seconds, and the block is logged to Automod actions. Runs independently of the main Automod toggle; staff roles and Automod-exempt roles/channels bypass it. `/newmemberlinks-setup` (admin) and the dashboard Automod tab. Settings in `guild_settings` (`new_member_link_enabled`, `new_member_link_days`).

## [1.12.4] - 2026-11-13

### Added
- Giveaway bonus entries (1.12.4) — `/giveaway start` takes optional `bonus_role` + `bonus_entries` (default 1, max 10); holders of that role get +N entries, and Nitro boosters get +1 automatically when the guild has a booster role configured. The draw is now **weighted** by total entries (`pickWeightedWinners`), and a winner's tickets are removed after winning so nobody wins twice in one draw. Entry confirmations show `Entries: N (includes X bonus)` with the reasons. Bonus entries live in the `giveaway_bonus` table; the giveaway embed, `/giveaway list`, and the dashboard Giveaways tab show the bonus rules.

## [1.12.3] - 2026-11-13

### Added
- Work job upgrades (1.12.3) — per-server job catalog (`work_jobs` table, chosen job in `user_jobs`): Dishwasher (30–80 coins, free, level 0), Barista (50–120, 200 coins, level 2), Mechanic (80–200, 500 coins, level 5), Developer (150–400, 1,500 coins, level 10), seeded on first use. `/jobs` lists them, `/job buy <name>` unlocks one (wallet coins + level requirement), `/job set <name>` picks an unlocked job. `/work` pays from your job's payout range with that job's flavor text (no job = the old 50–250 range). Dashboard Economy tab lists the server's jobs.

## [1.12.2] - 2026-11-13

### Added
- Nitro booster role (1.12.2) — `/boosterrole set <role>` (admin) picks the role Nitro boosters get automatically: granted when a member starts boosting, removed when they stop, with a one-time sweep granting it to current boosters on setup. `/boosterrole view` / `/boosterrole remove`. Guard: the role must sit below the bot's highest role. Stored in `guild_settings.booster_role_id`; dashboard Roles tab has the dropdown.

## [1.12.1] - 2026-11-13

### Added
- 24/7 music mode (1.12.1) — `/247 enable <voice channel>` (admin) keeps the bot in that voice channel around the clock: it stays connected even with an empty queue and rejoins if disconnected or kicked. `/247 disable` turns it off (the bot leaves); `/247 status` shows the state. A per-minute checker rejoins dropped connections. Settings in `guild_settings` (`music247_enabled`, `music247_channel_id`); dashboard Music tab has the toggle + channel dropdown. Rejoins are logged via the error logger (info level).

## [1.11.6] - 2026-11-13

### Added
- Invite-based auto-roles (1.11.6) — extends the invite tracker: `/inviterole add <invite_code> <role>` (admin) maps an invite code to a role, and members who join through that invite get the role automatically. The role is based on the code used, not the inviter. Guards: the code must be a real active invite in the guild (validated on add) and the role must sit below the bot's highest role. `/inviterole list` and `/inviterole remove <invite_code>` manage the rules (`invite_role_rules` table). Dashboard Invites tab has the code → role rules list with add/remove.

## [1.11.5] - 2026-11-13

### Added
- Multi-ticket panels (1.11.5) — multiple ticket panels per guild, each with its own category, staff role, and topic. `/ticket-panel create <title> <category> [staff_role] [channel] [description]` (admin) posts a new panel; `/ticket-panel list` (admin) shows every panel with its category; `/ticket-panel delete <id>` (admin) removes one. The existing `/ticket-setup` stays as the default/first panel. Tickets opened from any panel record which panel they came from (`tickets.panel_id`, added by migration; the bot falls back to the default panel if the column doesn't exist yet). Dashboard Tickets tab lists panels with create/delete.

## [1.11.4] - 2026-11-13

### Added
- Prestige levels (1.11.4) — extends leveling: at the max level (`config.json leveling.maxLevel`, default 100) a member can run `/prestige` — a confirm-button flow, since it resets level to 1 and XP to 0 — and gains +1 prestige. Each prestige grants a permanent +10% XP multiplier, capped at +100% (prestige 10): `multiplier = 1 + min(prestige, 10) × 0.1`. Prestige count is stored in `user_levels.prestige`, a ⭐ prestige badge shows on `/rank` and the rank card, and a configured prestige role (`guild_settings.prestige_role_id`) is granted permanently. `/prestige-leaderboard` shows the top prestige users. Dashboard Leveling tab has the prestige role setting and the prestige leaderboard.

## [1.11.3] - 2026-11-13

### Added
- Countdowns (1.11.3) — `/countdown create <title> <when> [channel]` (admin/staff) posts a countdown embed that updates itself every minute once under 24h is left, every 5 minutes before that. When it hits zero the message is edited to "🎉 \<title\> is here!" and the channel is pinged once. Times accept `in 2h30m`, `in 3d`, or an absolute date like `2026-12-25 18:00`. `/countdown list` shows active countdowns; `/countdown cancel <id>` (admin) cancels one and deletes its message. Stored in the `countdowns` table. Dashboard Events tab (Scheduled) has the list + create/cancel.

## [1.11.2] - 2026-11-13

### Added
- Emoji manager (1.11.2) — `/emoji-add <name> <image_url or attachment>` (admin with Manage Emojis) uploads a custom emoji — validated: PNG/JPG/GIF under 256KB, name 2–32 letters/numbers/underscores, and the server's emoji slot limit is checked first. `/emoji-remove <name>` (admin) and `/emoji-list` (ephemeral, paginated) round it out. Dashboard Emojis tab lists the server's emoji with add (URL field) + remove. Additions and removals are logged to the database (`emoji_logs` table).

## [1.11.1] - 2026-11-13

### Added
- DJ mode for music (1.11.1) — `/dj-setup <role> [enabled] [only_skip]` (admin) turns DJ mode on and picks the DJ role; `/dj` (admin) shows the current settings. When DJ mode is on, only the DJ role + admins can use the control commands (`/skip`, `/stop`, `/pause`, `/resume`, `/filter`, `/queue-clear`); everyone else gets an ephemeral error naming the DJ role. With `only_skip` on (the default), `/play`, `/lyrics`, `/queue` and `/nowplaying` stay open to everyone; with it off, every music command needs the DJ role. DJ mode can't be enabled without a DJ role set. Dashboard Music tab has the role dropdown, the toggle, and a read-only list of which commands are DJ-only.

## [1.10.6] - 2026-11-13

### Added
- Auto-translate (1.10.6) — messages in watched channels are detected and translated into the server's target language (default English) via Google's free unofficial translate endpoint (no API key; unofficial, no SLA, may rate-limit — failures are skipped and logged, never fatal). Language detection is a built-in heuristic (script + common-word matching), no extra dependency. `/translate <text> [to]` for on-demand translation, `/translate-setup` (admin) for channels + target language. Dashboard General tab has the translate settings. Bot messages and commands are never translated.

## [1.10.5] - 2026-11-13

### Added
- Button role menus (1.10.5) — select-menu role pickers, no reactions needed. `/rolemenu create|add|remove|list|delete` (admin, max 25 options per menu — Discord's select limit). Selecting an option toggles the role; the reaction-role requirements (required role / min days in server / min leveling level, 1.2.6) apply here too, with an ephemeral embed naming the missed requirement. Dashboard Roles tab lists menus and their options.

## [1.10.4] - 2026-11-13

### Added
- Member milestones (1.10.4) — round member counts (100, 250, 500, 1000, 2000, 5000, 10000 — configurable in `config.json milestones`) get a celebration embed in a configured channel, and the member who triggers one earns a 100-coin economy bonus. Each milestone fires once per guild (`milestones_hit` table). `/milestones` shows the next milestone with a progress bar; `/milestone-setup` (admin) sets the channel. Dashboard General tab shows milestone settings and the next milestone.

## [1.10.3] - 2026-11-13

### Added
- Economy heist (1.10.3) — group gamble. `/heist <bet>` opens a 60-second lobby (public message with a Join button); success chance is 40% + 10% per extra crew member (cap 90%). Success pays everyone their bet back x2; failure loses the bet. Bets use the wallet balance, min 50 / max 5000 coins (`config.json economy.heistMinBet/heistMaxBet`), 1-hour cooldown per user, all flows logged in `economy_transactions` (`heist_bet` / `heist_win`).

## [1.10.2] - 2026-11-13

### Added
- Daily trivia challenge (1.10.2) — one server-wide question per day, posted automatically at a configured hour (default 12:00 UTC) in a configured channel. Same question for the whole server (seeded by date + guild id), first correct answer wins 50 coins + a trivia point. Reuses the existing `src/data/trivia.json` bank — no second question bank. `/trivia-daily play` (answer today's), `/trivia-daily setup` (admin: channel + hour), `/trivia-leaderboard`. Dashboard Games tab has the settings and leaderboard.

## [1.10.1] - 2026-11-13

### Added
- Saved music playlists (1.10.1) — `/playlist save <name>` saves the current queue (playing track + queued tracks) as a named playlist, `/playlist load <name>` queues it back (voice channel required), `/playlist list [user]`, `/playlist delete`, `/playlist rename`. Per-user, per-server; max 10 playlists per user per server, max 50 tracks each. Dashboard Music tab lists playlists with delete.

## [1.9.6] - 2026-11-13

### Added
- Anti-nuke protection (1.9.6) — rolling-60s destructive-action counting (channel/role deletes, channel-create bursts, bans, kicks) with configurable threshold (default 5) and kick/ban/lockdown actions, role whitelist, owner DM + log-channel alerts, and audit records in `antinuke_events`. Detection is best-effort via the guild audit log, which can lag — the bot acts after the fact and cannot prevent the first deletions. New guild settings `antinuke_enabled`, `antinuke_action`, `antinuke_threshold`, `antinuke_log_channel_id`, `antinuke_whitelist_roles`. Dashboard Staff → Anti-Nuke page: per-server settings, whitelist, recent-events table.

## [1.9.5] - 2026-11-13

### Added
- Server rules embed (1.9.5) — `/rules-setup <channel>` (admin) opens a modal for a rules title and rules text and posts a single rules embed in the chosen channel; `/rules` (anyone) shows the current rules in an ephemeral embed; `/rules-edit` (admin) opens a prefilled modal and edits the posted message in place. Re-running setup edits the existing message instead of posting a duplicate — one rules message per guild, stored in the new `server_rules` table (`guild_id`, `title`, `content`, `channel_id`, `message_id`, `updated_at`). Dashboard General tab: rules editor with title, rules text, channel picker, and live preview.

## [1.9.4] - 2026-11-13

### Added
- Weekly economy lottery (1.9.4) — `/lottery buy [n1 n2 n3]`, `/lottery status`, `/lottery winners`: one ticket per user per week (default 100 coins from the wallet, 3 numbers 1–30 or random), jackpot = 50% of weekly ticket sales split between 3-match winners, 100-coin consolation for 2 matches. Draws run Sundays at 20:00 server time with results posted to the configured lottery channel and winners DM'd. New tables `lottery_tickets` / `lottery_draws`; new guild settings `lottery_ticket_price`, `lottery_channel_id`. Dashboard Economy tab: lottery status + recent draws.

## [1.9.3] - 2026-11-13

### Added
- Welcome DM (1.9.3) — new members can now also receive a private welcome DM. `/welcome-dm set <message>` (admin) sets the DM template (placeholders `{user}` `{username}` `{server}`) and enables DMs; `/welcome-dm toggle <enabled>` turns them on/off. Both replies are ephemeral and show a rendered preview. Settings live in new `guild_settings` columns (`welcome_dm_enabled`, `welcome_dm_message`). If a member's DMs are closed the DM is skipped silently and logged — the join flow never breaks. Dashboard Welcome tab: DM message field, toggle, and a test button that DMs the admin a preview.

## [1.9.2] - 2026-11-13

### Added
- Purge by user / purge contains (1.9.2) — `/purge <amount> [user] [contains]` — filtered message deletion (by user, by text, or both), on top of the existing unfiltered `/clear`. Pinned messages are skipped, messages older than 14 days are skipped (Discord bulk-delete limit) and counted separately in the reply, and every purge is audit-logged to the new `purge_logs` table.

## [1.9.1] - 2026-11-13

### Added
- Tempban (1.9.1) — `/tempban @user <duration> [reason] [delete_days]` — temporary bans with durations like `12h`, `7d`, `2w`, `30d`, auto-unbanned by a 5-minute expiry timer (plus once at startup). `/tempban-list` (active tempbans with banned-by, reason, and expiry) and `/tempban-cancel` (admin-only early unban). New `temp_bans` table; expiry processing only unbans users who are still banned and logs failures instead of crashing. Guards against tempbanning the server owner, yourself, or anyone with a higher/equal top role. Dashboard Moderation tab: active tempbans with cancel buttons.

## [1.8.9] - 2026-11-13

### Added
- Rank card image (1.8.9) — `/rank` now posts a 900×300 rank card image (avatar, username, level, XP progress bar, leaderboard rank, total messages) in the same theme as the welcome card, reusing the canvas setup; the text embed is the fallback if canvas fails. Total messages counts every message since this feature was added (`user_levels.messages` — add the column on existing installs: `ALTER TABLE user_levels ADD COLUMN messages INT UNSIGNED NOT NULL DEFAULT 0;`). Dashboard Leveling tab: rank card preview with sample data.

## [1.8.8] - 2026-11-13

### Added
- Inactive-member re-engagement (1.8.8) — `/reengage-setup enable [days] [channel]` (admin) turns on a daily job (10:00) that DMs members inactive for N days (default 30) a friendly "we miss you" message — at most once per member per 30 days, never bots, never members who joined less than N days ago, never members who opted out with `/reengage-optout` (anyone). `/reengage-preview` (admin) shows who would be messaged without sending anything. Activity is read from the data the bot actually records: `user_levels.last_xp_at` (last message that earned XP), `voice_sessions` (last voice session), `user_stats.last_seen` (last slash-command use). Logs in `reengage_logs`, opt-outs in `reengage_optouts`; dashboard Analytics page shows the inactive count and last-run summary.

## [1.8.7] - 2026-11-13

### Added
- Auto-publish announcements (1.8.7) — `/autopublish add|remove|list` (admin) manages announcement channels that auto-publish. Messages posted in a configured announcement channel (type GUILD_ANNOUNCEMENT) are crossposted automatically. Bot messages and already-published messages are skipped; failures go to the error log. Channels in `guild_settings.autopublish_channels` (JSON); dashboard Announcements tab.

## [1.8.6] - 2026-11-13

### Added
- Message bookmarks (1.8.6) — `/bookmark add <message_id or link> [note]` saves a message to your own list (only messages in channels you can read); `/bookmark list` shows yours (ephemeral, with jump links); `/bookmark remove <id>` removes one. A message context-menu command "Bookmark message" is also registered. Only a 500-character excerpt is stored — never the full message body. Bookmarks in `bookmarks`.

## [1.8.5] - 2026-11-13

### Added
- AFK voice channel auto-create (1.8.5) — `/afkchannel-setup` (admin) sets the primary AFK channel and the max users (default 10). When the primary AFK channel reaches max users, the bot creates a second AFK voice channel ("AFK 2") in the same category; when it empties, it's deleted. If the primary is empty for 10 minutes and a secondary exists and is also empty, the secondary is deleted. Settings in `guild_settings` (`afk_autocreate_enabled`, `afk_channel_id`, `afk_max_users`); dashboard Temp VC tab.

## [1.8.4] - 2026-11-13

### Added
- Invite rewards (1.8.4) — `/invitereward add <invites> <role|coins> <value>` (admin), `/invitereward list`, `/invitereward remove <invites>`. When a member's valid invite count reaches a configured milestone, the reward (role or coins to their economy wallet) grants automatically — once per milestone — and they're DM'd, plus a post in the invite log channel if set. Fake joins never count. `/myinviterewards` shows progress to the next reward. Milestones in `invite_rewards`, grants in `invite_reward_grants`; dashboard Invites tab lists them with add/remove.

## [1.8.3] - 2026-11-13

### Added
- Auto-role on level — announcement side (1.8.3) — level role rewards already auto-grant on level-up (1.3.5); this version adds the announcement channel. `/levelup-channel set <channel>` (admin) picks where the bot posts an embed when someone levels up AND gains a role; `/levelup-channel view` / `clear` manage it. `/levelrewards` already shows which roles auto-grant at which levels. Channel in `guild_settings.levelup_channel_id`; dashboard Leveling tab has the dropdown + reward roles list.

## [1.8.2] - 2026-11-13

### Added
- Ticket ratings (1.8.2) — when a ticket closes, the creator is DM'd a 1–5 star prompt (buttons) with an optional comment modal. If their DMs are closed the prompt is skipped silently and the skip is logged. `/ticket-ratings` (staff) shows the average rating, count, and recent ratings with comments; dashboard Staff → Tickets page has the average card + ratings table. Ratings in `ticket_ratings`.

## [1.8.1] - 2026-11-13

### Added
- Poll results chart (1.8.1) — when a poll ends, the results message includes a bar chart (node-canvas, already installed for the welcome cards) with each option's vote count and percentage. `/poll-results <message_id or link>` shows any poll's results with the chart, live or ended. Final tallies are stored in `polls.final_counts` so results survive restarts (add the column on existing installs: `ALTER TABLE polls ADD COLUMN final_counts JSON NULL;`). Dashboard Polls tab shows past polls with charts.

## [1.7.8] - 2026-11-13

### Added
- Embed builder (1.7.8) — `/embed create` (admin) — modal (title, description, color), then a second modal for image/footer/channel — posts the finished embed to the chosen channel. `/embed edit <message_id or link>` (admin) edits an existing bot-posted embed in place. Built embeds stored in the `embeds` table; dashboard Embeds tab lists them with edit (form) and delete.

## [1.7.7] - 2026-11-13

### Added
- Snipe (1.7.7) — `/snipe [channel]` and `/editsnipe [channel]` (staff only) show the last deleted message / last edited message's before-and-after as an embed. In-memory only — deleted message content is never written to the database or the error log — kept per channel for 10 minutes. If nothing recent, the bot says so.

## [1.7.6] - 2026-11-13

### Added
- Custom status roles (1.7.6) — `/statusrole add <text> <role>` (admin), `/statusrole remove <text>`, `/statusrole list`. On presence update, if a member's custom status contains the trigger text (case-insensitive) the role is granted; when it stops containing it, the role is removed. A 10-minute sweep catches missed updates. Guards: the role must sit below the bot's highest role; bots never get status roles. Honest note: custom statuses only update when Discord sends a presence update, so there can be a delay. Rules in `status_roles`; dashboard Roles tab lists them with add/remove.

## [1.7.5] - 2026-11-13

### Added
- Image-only starboard (1.7.5) — `/starboard-image-setup` (admin) sets a separate image channel + threshold (default 3). Same star-reaction flow as the main starboard, but only messages with image/video attachments qualify — they post as a large-image embed in the image channel. If no image channel is set, image posts go to the main starboard as before. Settings in `guild_settings` (`image_starboard_channel_id`, `image_starboard_threshold`); dashboard Starboard tab.

## [1.7.4] - 2026-11-13

### Added
- AFK voice kick (1.7.4) — `/afkvoice-setup` (admin) enables it, sets the minutes threshold (default 30) and the AFK channel (blank = disconnect instead). On voice state changes the bot tracks when a member goes mute/deafened; a 5-minute timer moves members muted/deafened continuously longer than the threshold to the AFK channel. Never moves bots, members already in the AFK channel, or holders of a configurable exempt role. Moves logged to `afk_voice_moves` + modlog if set. Dashboard Moderation tab has the settings.

## [1.7.3] - 2026-11-13

### Added
- Slowmode presets (1.7.3) — `/slowmode set <seconds> [channel]` (admin) applies immediately; `/slowmode-schedule <channel> <day_seconds> <night_seconds> <night_start> <night_end>` (admin) sets a day/night schedule — a 15-minute timer applies the right value for the current hour. `/slowmode-schedule-remove <channel>` (admin). Schedules in `slowmode_schedules`; dashboard Moderation tab lists and edits them.

## [1.7.2] - 2026-11-13

### Added
- Event scheduler (1.7.2) — `/event create <title> <date/time> [description] [channel]` (staff) posts an embed with Going / Maybe / Can't go buttons; `/event list`, `/event cancel <id>` (admin). A 1-minute timer sends RSVP'd members (Going/Maybe) a DM reminder 1 hour before — channel mention if their DMs are closed — and posts a "starting now" message in the channel. Events in `scheduled_events`, RSVPs in `event_rsvps`. Dashboard Events tab lists upcoming events with RSVP counts and can create/cancel them.

## [1.7.1] - 2026-11-13

### Added
- Wordle / daily games (1.7.1) — `/wordle` — one game per user per day, same word for everyone in the server (seeded from date + guild id, like daily trivia). Guess via modal (5 letters, 6 guesses), green/yellow/grey-square feedback, win/lose embed, streak tracked (consecutive winning days; a loss or missed day resets to 0). `/wordle-leaderboard` shows top streaks/wins. The word list is `src/data/words.json`: 1,200 common answers + 14,855 allowed guesses, from the open tabatkins/wordle-list and first20hours/google-10000-english lists — not hand-written. Games in `wordle_games`. Dashboard Games tab shows today's word (staff only) and the leaderboard.

## [1.6.6] - 2026-11-13

### Added
- Voice leaderboard (1.6.6) — `/voicelb` ranks members by total voice time, from `voice_sessions`; `/voicetime [user]` shows your (or their) total voice time. Voice time only counts when not muted/deafened and at least one other non-bot user is in the channel (the same rules as voice XP, 1.4.3).

## [1.6.5] - 2026-11-13

### Added
- Birthday role (1.6.5) — `/birthday-role` (admin) picks a role that is granted to a member on their birthday and removed the next day. The daily birthday checker handles both the grant and the removal; grants are tracked in `birthday_roles_granted` so a role is never double-granted or left behind.

## [1.6.4] - 2026-11-13

### Added
- Confessions (1.6.4) — `/confess <text>` posts an anonymous confession; the author is never shown publicly (posts show only "Anonymous" + a number). A staff approval queue is on by default: confessions wait in a review channel until staff approve or deny them, and denied confessions are never posted. Approval can be turned off per server. Authors are visible to staff only in the review queue (`confessions` table).

## [1.6.3] - 2026-11-13

### Added
- Daily streaks (1.6.3) — `/daily` now builds a streak: +25 XP per streak day, with the streak bonus capped at +500, tracked in the `streaks` table. Milestone crates are awarded at 7/30/100-day streaks. `/streak` shows your current streak and `/streak-leaderboard` ranks the longest streaks. Missing a day resets the streak to 0.

## [1.6.2] - 2026-11-13

### Added
- XP role shop (1.6.2) — per-server configurable: each guild has its own `xp_shop_items` catalog and prices, no global catalog. `/xpshop` lists your server's items, `/xpshop-add <role> <xp_price>` (admin) adds one, `/xpshop-remove <role>` (admin) removes one. Buying spends leveling XP (not coins) and grants the role.

## [1.6.1] - 2026-11-13

### Added
- Thread auto-archive control (1.6.1) — per-channel archive-duration overrides in `thread_archive_settings`: `/threadarchive set <channel> <duration>` (admin) sets 1h/24h/3d/1w or off. Threads in overridden channels are auto-archived after the chosen inactivity, skipping pinned threads and threads with recent staff activity. Dashboard Moderation tab lists the overrides.

## [1.5.5] - 2026-11-13

### Added
- Quote system (1.5.5) — `/quote <text> [author]` saves a quote, `/quotes [user]` lists saved quotes, `/quote-random` posts a random one, and `/quote-leaderboard` ranks who has the most saved quotes (`quotes` table). Quote embeds are public posts.

## [1.5.4] - 2026-11-13

### Added
- Server backup/restore (1.5.4) — `/serverbackup create` (admin) exports roles, channels, and bot settings to a JSON file in `backups/`; `/serverbackup restore <file>` (admin) restores them with a two-step confirm. Non-destructive by default: nothing existing is deleted unless explicitly confirmed. Message history is NOT backed up (stated in the README).

## [1.5.3] - 2026-11-13

### Added
- Anti-ghost-ping (1.5.3) — when a message that pinged someone is deleted, the bot posts a callout naming who was ghost-pinged and by whom (plus the modlog, if set). Bot and automod deletions are excluded, and at most 1 callout is posted per user per minute. `/ghostping-setup` (admin) sets the callout channel and toggle.

## [1.5.2] - 2026-11-13

### Added
- Temp roles (1.5.2) — `/temprole give <user> <role> <duration>` (mod) grants a role that expires automatically on a minute timer (`temp_roles` table); expiry is logged to the modlog. `/temprole list` shows active temp roles and `/temprole remove` ends one early.

## [1.5.1] - 2026-11-13

### Added
- Media auto-threads (1.5.1) — when a message with an image/video attachment is posted in a configured media channel, the bot creates a thread on it for discussion. `/mediathreads set <channel>` (admin) toggles a channel; `/mediathreads list` shows the configured channels.

## [1.4.6] - 2026-11-13

### Added
- Modmail (1.4.6) — members DM the bot to open a modmail thread in a staff channel; staff replies relay back to the member's DMs and member DMs relay into the thread (`modmail_threads` / `modmail_messages` tables). `/modmail-setup` (admin) picks the staff channel, `/modmail-close` (staff) closes a thread, `/modmail-block` (staff) blocks a user from modmail (`modmail_blocks`).

## [1.4.5] - 2026-11-13

### Added
- Clips with live announcements (1.4.5) — when a streamer goes live, the announcement can include their latest Twitch clip (Helix) or, for YouTube streamers, their latest video (YouTube has no clips API). `/stream-clip-toggle <streamer>` (admin) turns the clip on or off per streamer. If the clip fetch fails, the live announcement still goes out — a clip failure never blocks it.

## [1.4.4] - 2026-11-13

### Added
- Self-assignable color roles (1.4.4) — `/color list` shows the server's color roles, `/color set <role>` gives you one color role at a time (your old one is removed), `/color remove` clears it. `/color-add` and `/color-remove-role` (admin) manage the catalog (`color_roles` table). The bot checks role hierarchy before granting.

## [1.4.3] - 2026-11-13

### Added
- Voice XP (1.4.3) — members earn leveling XP for time in voice channels (default 2 XP/min), using the same `user_levels` table as message XP. Only counts when not muted/deafened and at least one other non-bot user is present. `/voicexp` (admin) shows the setting; voice sessions are recorded in `voice_sessions`.

## [1.4.2] - 2026-11-13

### Added
- Minecraft live status widget (1.4.2) — `/mcstatus-setup <server> [channel]` (admin) posts an embed showing a Minecraft server's live status (online players, version, MOTD) that refreshes every 5 minutes (`mc_widgets` table). Reuses the existing Minecraft ping provider.

## [1.4.1] - 2026-11-13

### Added
- AI chat/Q&A (1.4.1) — `/ask <question>` plus an AI channel, answered from the owner's own OpenAI-compatible API key in the `config.json` `ai` section (get a key at platform.openai.com/api-keys; see `_whereToGetKeys`). 10-second per-user rate limit, daily per-guild cap default 100, usage logged in `ai_usage`. If no key is configured, the feature replies with a clear disabled message instead of failing.

## [1.3.6] - 2026-11-13

### Added
- Custom welcome images (1.3.6) — new-member welcome posts can use a 900x300 canvas card with the member's avatar, name, and member count (`welcomeCard.js`, node-canvas). Falls back to a plain embed if canvas fails to load (missing native build deps — documented in the README). Toggle in the welcome settings / dashboard Welcome tab.

## [1.3.5] - 2026-11-13

### Added
- Level-up reward reminders (1.3.5) — `/levelrewards` lists the level roles and the level at which each is granted, plus any reminders you have set. A "Remind me" button on a reward you haven't reached stores a reminder (`level_reminders` table) and the bot DMs you when you hit that level. If the guild has no level rewards configured, the command says so.

## [1.3.4] - 2026-11-13

### Added
- Server analytics page (1.3.4) — dashboard Analytics page with joins/leaves over time, messages per day, top channels, and top users, drawn from real MySQL data (`guild_daily_stats`, `message_logs`, `user_stats`) with vanilla-JS charts. No made-up numbers.

## [1.3.3] - 2026-11-13

### Added
- XP boosts (1.3.3) — `/xpboost start <multiplier> <duration>` (admin) starts a server-wide XP boost, `/xpboost stop` ends it early, `/xpboost status` shows the active boost and time left (`xp_boosts` table). Boosts multiply message (and voice) XP while active.

## [1.3.2] - 2026-11-13

### Added
- Ticket transcripts in dashboard (1.3.2) — Staff → Transcripts lists every closed ticket's HTML transcript with search, view, and download (`ticket_transcripts` index table; the list backfills from transcript files on disk so older transcripts show up too).

## [1.3.1] - 2026-11-13

### Added
- Giveaway requirements (1.3.1) — `/giveaway start` now takes optional `required_role`, `min_days`, and `min_level`; members who don't meet them can't enter and get an ephemeral embed naming exactly what they missed (role, days in server, or leveling level). Requirements are stored on the giveaway and shown on the giveaway embed.

## [1.2.7] - 2026-11-13

### Added
- Weather commands (1.2.7) — `/weather <location>` (temperature, feels-like, condition, humidity, wind, pressure, visibility, sunrise/sunset) and `/forecast <location> [days 1-7]` (high/low, condition, precipitation chance per day), powered by Open-Meteo — free, no API key. Locations accept a city name, ZIP code, or "latitude,longitude". `/weather-set` (admin) stores a per-server default location and units (`guild_settings.default_weather_location`, `weather_units`); imperial (°F/mph) by default, metric (°C/km/h) via an option or the server default. Unknown places and API outages get clear error embeds (failures logged via the error logger, never a crash).

## [1.2.6] - 2026-11-13

### Added
- Reaction roles with requirements (1.2.6) — `/reactionroles-add` now takes optional `required_role`, `min_days`, and `min_level`; members who miss a requirement get an ephemeral embed naming exactly what they missed (required role, days in server, or leveling level). `/reactionroles-list` and the dashboard Reaction Roles tab show each mapping's requirements. Requirements live in new `reaction_roles` columns (`required_role_id`, `min_days_in_server`, `min_level`).

## [1.2.5] - 2026-11-13

### Added
- Birthday system (1.2.5) — `/birthday set <month> <day> [year]` (real-date validation, Feb 29 handled), `/birthday remove`, `/birthday list` (upcoming, with ages); `/birthday-setup` sets the announcement channel and hour (default 9 AM, bot host local time). A daily/hourly checker posts a birthday embed once per user per year (`birthdays` table, `announced_last_year`). Dashboard Birthdays tab with channel/hour settings and the upcoming list.

## [1.2.4] - 2026-11-13

### Added
- Music extras (1.2.4) — `/filter bassboost|nightcore|vaporwave|8d|off` (FFmpeg re-encoding via prism-media; applying a filter restarts the current track with the filter on). `/lyrics [song]` from the free lyrics.ovh API (no key). `/nowplaying` rich embed with progress bar, requester, queue position, and filter status. `/play` now accepts Spotify track links — the track is matched on YouTube via Spotify's public oEmbed endpoint; Spotify audio is never streamed directly, and playlist/album links only match their top YouTube result (documented in the README and wiki).

## [1.2.3] - 2026-11-13

### Added
- Temporary voice channels (1.2.3) — joining a designated "create" voice channel spins up a personal voice channel named after the member (in a chosen category) and moves them in; it is deleted when empty (`temp_channels` table). Owner controls with `/tempvc limit|lock|unlock|rename|kick|claim`. Dashboard Temp VC tab for the create channel and category.

## [1.2.2] - 2026-11-13

### Added
- Counting + bump reminders (1.2.2) — counting game in a configured channel: messages must start with the next number, same user twice in a row or a wrong number deletes the message and resets the count to 0 (`counting_settings` table, `current_count`/`highest_count`). `/counting-setup`, `/counting-reset`. Bump reminders: `!d bump` and DISBOARD bump confirmations are recorded; 2 hours later the bot posts a "Time to bump!" reminder in the configured channel (`bump_settings` table). `/bump-setup`, `/bump` (timer / record a manual bump). Dashboard Counting tab.

## [1.2.1] - 2026-11-13

### Added
- Verification gate (1.2.1) — new members verify before getting the member role. Button mode (click Verify) or captcha mode (click Verify, then answer a quick math question in a modal — image-free captcha, no image generation). `/verify-setup` (channel, role, mode — posts the Verify panel), `/verify-toggle`. New members are DM'd where to verify; grants are logged to `verification_logs`. Dashboard Verification tab.

## [1.1.2] - 2026-11-13

### Added
- Fancy dashboard redesign — glassmorphism cards, sidebar layout, Inter font, toggle switches, hover-lift server cards.
- Staff area on the dashboard — bot overview, global command/feature toggles, staff management, owner broadcast, errors page, backups page.
- Streams management on the dashboard — add/edit/remove/refresh watched streamers; live-channel name that renames to say a streamer is live and restores the original name when they go offline; per-server live-channel name template stored in MySQL (`{name}`, `{game}`, `{title}`), editable on the dashboard or with `/stream-template`.
- Applications — `/application-create`, `/apply`, review channel with Accept/Deny buttons, role grant + DM on decision, dashboard review queue.
- Invite tracker — who invited who, leaves, fake-account flagging, vanity URL joins, leaderboard, dashboard tab.
- Error logging for staff — every error/warn into the `error_logs` table (backfilled from file if MySQL is down), `/errors`, `/error <id>`, dashboard Staff → Errors page.
- Daily database backups — 3 AM, 30-day retention, `/backup`, dashboard Staff → Backups page with downloads, restore script.
- Config key links — every API key in `config.json` has its official "get it here" link next to it.
- First-run setup wizard — 8 steps with test-connection buttons, reachable through a domain via a one-time setup token, plus Nginx reverse-proxy support (`deploy/nginx/`).
- GitHub repo — private `Acebennett22/discord-bot`.
- `/hostinfo` (owner-only) — host OS/CPU/memory/disk/runtime specs.
- `/announce` (admin) — announcement embeds with color, image, footer, role ping, and plain-text mode.
- Welcome & goodbye messages — templated join/leave embeds (`{user}`, `{username}`, `{server}`, `{membercount}`), dashboard Welcome tab.
- Automod — spam detection, banned-words filter, link/invite blocking, exempt roles/channels, dashboard Automod tab.
- Suggestions — `/suggest` with 👍/👎 voting (one vote per user), staff Approve/Deny/Implement, dashboard Suggestions tab.
- Economy — `/balance`, `/daily`, `/work`, `/pay`, `/eco-leaderboard`, `/shop`, `/shop-add`, `/deposit`, `/withdraw`; wallet + bank in MySQL, shop roles, dashboard Economy tab.
- Casino — `/slots`, `/blackjack` (Hit/Stand buttons, 3:2 blackjack), `/roulette`, `/gamble-coinflip`, `/gamble-dice` on the same wallet balance; min bet 10 / max 10,000, 5s cooldown, wins/losses in `economy_transactions`.
- Starboard — starred messages posted to a starboard channel with live counts, dashboard Starboard tab.
- Custom commands — per-server trigger words with stored replies, dashboard Custom Commands tab.
- Message logging (modlog) — deleted/edited messages stored in MySQL and posted to a modlog channel (secrets redacted).
- AFK — `/afk` / `/afk-remove`, mention notices, auto-clear on return, optional `[AFK]` nickname prefix.
- Polls — `/poll` / `/poll-end`, reaction voting with one vote per user and a live tally.
- Auto-role + sticky roles — `/autorole set|remove|view|sticky`, roles saved on leave and restored on rejoin, dashboard Roles tab.
- Scheduled messages & reminders — `/schedule`, `/schedule-list`, `/schedule-cancel`, `/remindme`; stored in MySQL so they survive restarts, dashboard Scheduled tab.
- FAQ auto-responder — trigger phrases (exact or contains) answered in-channel, `/faq-add` / `/faq-remove` / `/faq-list`, dashboard FAQ tab.
- Presence — rotating Discord status with live stats (`{guilds}`, `{users}`, `{commands}`, `{uptime}`, `{version}`), `/presence set|reset|list` (owner), dashboard Staff → Presence section.
- Bot version in `/botstats` and `/status` (read from `package.json`).
- Version/Changelog page on the dashboard (`/version`), rendered from this file.
- Inventory, crates & trading — `/buy`, `/sell`, `/inventory`, `/open-crate`, `/use`, `/trade`, `/trade-cancel`; Common/Rare/Legendary crates with weighted loot, daily item rewards on `/daily`, a 25%-off daily deal per guild, and atomic player-to-player trades (one DB transaction).
- Bot tracking — join scoring (account age, avatar, username patterns, join bursts, creation clustering), flag/kick/ban auto-actions (flag-only by default), `/botflags`, `/botflag`, `/botflag-clear`, `/bottrack`, and a Staff → Bot Tracking dashboard page.
- Wiki/docs page on the dashboard (`/docs`) — getting started, a command reference generated live from the bot's command files, feature guides, FAQ, and client-side search.
- Dashboard JavaScript layer — `dashboard/public/app.js` + per-page modules (`js/settings.js`, `js/staff.js`, `js/setup.js`, `js/docs.js`): fetch-based saves with toasts, immediate toggles, live list refresh, DOM row removal on delete, 30s staff-overview auto-refresh, client-side wizard navigation, live previews, and docs search. EJS server render + plain-POST fallback remain for no-JS browsers.

### Changed
- All slash-command replies are ephemeral — only the public posts a command is meant to make in a channel (polls, announcements, suggestions, FAQ replies) stay public.
- The first-run setup wizard now auto-runs both `sql/schema.sql` and `sql/premium.sql`.
- Premium features (economy, starboard, custom commands, message logs, AFK, polls, auto-role/sticky roles, scheduled messages, FAQ, presence) live in `sql/premium.sql`, separate from `sql/schema.sql`.
- Bot version bumped to 1.1.2.
- Dashboard default port is now 3010 (was 3000) — `config.json` `dashboard.port`, redirect URI, Nginx config, and README updated.

### Fixed
- Setup wizard SQL runner no longer drops the first `CREATE TABLE` in a schema file when the file starts with a header comment.

## [1.0.0] - 2026-11-12

### Added
- Initial release: moderation (`/kick`, `/ban`, `/unban`, `/timeout`, `/warn`, `/clear`), music (`/play`, `/skip`, `/stop`, `/queue`, `/pause`, `/resume` via YouTube), tickets with HTML transcripts, leveling/XP with rank and leaderboard, giveaways, reaction roles, game server status with pluggable providers, stream notifications (Twitch, YouTube, Kick), Steam account linking, server stats channels, multi-server support with sharding, MySQL logging/stats, and a web dashboard with Discord OAuth2.
