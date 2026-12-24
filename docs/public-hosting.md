# Oracle Raven — public hosting operations

How the public bot is run, and what Ace must do by hand in the
Discord Developer Portal / listing sites. Nothing here submits
anything; listings are paste-ready in `docs/listing-copy.md`.

## Manual steps (Ace, in order)

1. **Discord Developer Portal** (https://discord.com/developers/applications
   → Oracle Raven → Bot tab):
   - **Public Bot: ON** — anyone can add it. (Off = only you can.)
   - **Server Members Intent: ON**, **Message Content Intent: ON**,
     **Presence Intent: ON** — the bot requests these; at 100+ servers
     Discord requires verification for privileged intents (see below).
   - Requires OAuth2 Code Grant: **OFF** (the invite link must work
     without it).
2. **General Information tab**: description, tags, icon, cover image;
   set **Terms of Service URL** to
   `https://dashboard.blairsvillenetworksolutions.xyz/terms` and
   **Privacy Policy URL** to
   `https://dashboard.blairsvillenetworksolutions.xyz/privacy`.
   These URLs are required for the App Directory.
3. **OAuth2 tab**: redirect URI
   `https://dashboard.blairsvillenetworksolutions.xyz/callback` must be
   present (dashboard login). Default authorization link: scopes
   `bot` + `applications.commands`, permissions = the invite integer
   below.
4. **Support server**: created — https://discord.gg/a6mDwgvD4q. Set
   `dashboard.supportServerUrl` in config.json to that invite and
   restart the dashboard so the landing page links it (until then
   it links `/support`). `config.example.json` already defaults
   to this invite.
5. **App Directory** (Developer Portal → App Directory): fill from
   `docs/listing-copy.md`, submit for review. Needs the ToS/privacy
   URLs above and a support server.
6. **top.gg**: create account, add bot, paste from
   `docs/listing-copy.md`. Webhook/vote rewards are not wired — skip
   or ask for a follow-up build.
7. **100-server verification**: Discord requires bot verification
   (and privileged-intent approval) before a bot can join its 101st
   server. Apply early — review takes weeks. The application asks
   why each privileged intent is needed: Server Members (welcome,
   leveling, invite tracking, verification), Message Content
   (automod, leveling XP, custom commands, counting), Presence
   (status roles / activity stats).

## Invite permissions (least privilege)

The invite integer lives in config `dashboard.invitePermissions`;
the default in code/config.example is the audited set documented in
`docs/listing-copy.md`. **Administrator is never requested.**
Server admins can trim permissions after inviting; features that
lose a permission fail with a clear error instead of breaking.

## Abuse controls in place

- **Blacklists**: guild blacklist = bot auto-leaves and refuses
  commands; user blacklist = no responses anywhere — enforced in
  the dispatcher, button/modal handlers, message handlers
  (custom commands/FAQ/modmail/AI/XP), and dashboard suggestions. Owner-managed
  (`/owner blacklist-add`, Staff → Blacklist). Enforced in the
  dispatcher, autocomplete included, plus a 60s leave sweep.
- **Command rate limits**: 10 commands/10s burst and 30/minute per
  user, 120/minute per guild (`config.rateLimits`). Owner exempt.
- **Music**: queue cap 25/guild (`music.maxQueueSize`), 5 queued
  tracks per person (`music.maxTracksPerUser`; playlist loads
  exempt), 10 playlists × 50 tracks per user per guild.
- **Suggestions**: feature suggestions 5/hour per dashboard account;
  in-server suggestions capped at 3/hour per user per guild,
  voting is one vote per user with toggle/switch, no vote stuffing.
- **Dashboard**: global + login (10/15min) + setup + suggest rate
  limiters, CSRF on mutations, session cookies httpOnly.
- **Anti-nuke**: ON by default for brand-new guilds (kick at 5
  destructive actions/60s; administrators get a 3×/min-15 threshold;
  guild owner and the bot are exempt; routine mod bans/kicks by
  permission holders never count). Existing guilds keep their
  setting. Guilds can whitelist roles or turn it off.
- **AI chat**: off by default per guild, daily usage cap.

## Data retention

- Bot removed from a guild → departure recorded; **data purged
  after `publicHosting.dataRetentionDays` (default 30)** unless the
  bot is re-added first. Daily sweep, shard 0 only.
- `/owner purge-guild guild_id confirm:true` purges immediately
  (privacy requests).
- Purge covers every `guild_id` table (discovered live), child
  tables (giveaway entries, modmail messages, suggestion votes,
  event RSVPs, role-menu items, game-server status), transcript /
  server-backup / guild-avatar files, and `warns.json` keys.
  Kept: guild blacklist (enforcement), global feature suggestions
  (origin metadata scrubbed).
- Deleted/edited message content is stored **only** for guilds with
  a message log channel configured, and message logs older than
  90 days are deleted by the daily sweep.
- Full-DB backups rotate at 30 days, so purged data ages out of
  backups within that window. `logs/bot-errors.log` is not
  per-guild purged (error text + IDs, secrets scrubbed, no message
  content by design).

## Sharding

Already sharded: `npm start` runs the ShardingManager with
`sharding.mode: "auto"` (Discord-recommended count, ~1 shard per
1,000 guilds). Per-guild work runs on the shard owning the guild;
global-DB timer loops (birthdays, bump, trivia, widgets, lottery,
countdowns, events, streams, game servers, backups, guild-data
sweep) are shard-0 guarded; guild-cache loops run per owning
shard; scheduler/giveaways use atomic DB claims; voice/temp-VC
sweeps are owning-shard only. Thresholds to watch:

- **100 guilds**: Discord verification gate (above) — the real
  first wall, not performance.
- **~1,000 guilds**: auto-sharding adds shard 2; verify presence,
  health alerts, and `/utility shards` after the first multi-shard
  restart.
- **2,500 guilds**: Discord requires sharding (already done) and
  large-bot gateway concurrency limits apply to identify rate —
  shard spawn timeout is 60s; raise if spawns start timing out.
- Dashboard is a separate process reading MySQL + Discord REST; it
  does not shard and does not need to.
