# Code Review — Oracle Raven (discord-bot) — for 2.0.0

> **ARCHIVED / HISTORICAL (moved here in the 3.1.0 cleanup).** This audit
> was written against 1.16.23 (2026-12-06) to scope the 2.0.0 release.
> Its findings were addressed across 1.17.0 / 2.0.0 and the 2.x line —
> do not treat anything below as a current bug list, and do not
> re-implement fixes from it without re-verifying against current code.
> Kept for the reasoning and the finding IDs (H-/M-/L-) that code
> comments still cite.

- **Repo:** `~/workspace/discord-bot/` (Acebennett22/discord-bot, private), main @ **1.16.23, commit f7be316**
- **Date:** 2026-12-06
- **Method:** five parallel audit passes (core runtime, tickets/economy, dashboard/backup, moderation/safety, music/voice/features) plus a targeted verification of the poll-votes bug. Every finding below is grounded in a quoted call site; speculative items are marked UNCONFIRMED with the check that would confirm them.
- **Scope note:** audit only. Nothing in this file was fixed, committed, or deployed.

## Summary

The bot is broadly well built — SQL is parameterized throughout, owner commands are fail-closed, and several subsystems (trade swaps, casino payout maths, automod detectors, EJS escaping) are sound. But it has one systemic defect that silently breaks a dozen features, one critical backup-integrity hole, and a long tail of check-then-act races and swallowed database errors that move money, XP, and roles incorrectly. The single highest-value fix for 2.0.0 is a shared JSON-column normalization helper: mysql2 returns MySQL `JSON` columns already parsed, and at least 20 read sites still call bare `JSON.parse()` on them, which throws into a `catch` that returns empty — so polls, lotteries, crates, level-role rewards, automod exemptions, applications, embeds, playlists, wordle, trivia, and media threads are all silently dead or wrong. The same swallowed-error shape in `db.query()` (it returns `null` on any failure instead of throwing) underlies most of the money/XP findings: callers proceed as if writes succeeded. Fixing those two root causes plus the backup filename collision resolves roughly half the findings in this report.

## Counts (2.0.0 scope)

| Severity | Count |
|---|---|
| Critical | 1 |
| High | 23 |
| Medium | 38 |
| Low | 36 |
| **Total** | **98** |

One further verified finding — poll votes never saved — is **excluded** from these counts: it is being fixed separately as **1.17.0** (see "Verified but fixed in 1.17.0" at the end).

## Cross-cutting root causes

Three patterns explain most findings. Fix the pattern, not just the instance.

1. **JSON double-parse (H-01 + 1.17.0 poll fix).** mysql2 returns `JSON` columns already parsed. Bare `JSON.parse(col)` throws; the ubiquitous `catch { return [] / {} }` then silently substitutes empty data. The fix is one shared helper — return the value as-is when already an object/array, else parse a string in try/catch — used at every site. Safe examples already in the repo: `src/utils/tickets.js:81` (`normalizePingRoleIds`), `src/utils/guildSettings.js:160,223,234`, `src/utils/translate.js:103-138`.
2. **`db.query()` swallows all errors (M-08 and its High consequences H-06/H-07/H-08).** `src/utils/database.js:250-258` catches every error and returns `null`. Callers that never check the result proceed as if writes succeeded (charging users for tickets/crates that were never created, paying quest rewards twice, marking reminders sent when delivery failed). Fix: use `queryDetailed()` (already exists) at every write whose result matters, or introduce a throwing query variant for writes.
3. **Check-then-act races (H-06/H-07/H-08/H-20/H-21/H-22, M-06/M-27/M-29/M-30/M-33).** Read a value, decide, then write unconditionally. Two concurrent actors both pass the check. Fix: conditional writes (`UPDATE ... WHERE <expected state>` + `affectedRows === 1`) or `SELECT ... FOR UPDATE` inside `db.withTransaction` (which already exists and is used correctly by `src/utils/trading.js`).

---

## Critical

### C-01. Concurrent same-minute DB backups write to the same file and corrupt each other
- **Severity:** Critical (data loss — the backup itself is destroyed, and both runs report success)
- **File:** `scripts/backup-db.js:24-26` (`backupFilename`), `:49-60` (`runBackup`), `:79-95` (`fail`)
- **What is wrong:** The backup filename has minute granularity and there is no lock, uniqueness, or in-flight guard:
  ```js
  function backupFilename(date = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.sql.gz`;
  }
  // runBackup(): const out = fs.createWriteStream(outPath); dump.stdout.pipe(gzip).pipe(out);
  ```
  Two `runBackup()` calls in the same wall-clock minute — daily cron firing while a staff member clicks "Backup now" (`POST /api/staff/backup-now`, `src/dashboard.js:2816`), the owner running `/backup` at the same time, or two dashboard processes — open two write streams on the same path. Both `mysqldump` outputs are gzipped into the same file, interleaving/truncating it. Each run's `checkDone` stats the same file, logs `success` to `backup_logs`, and returns `{ ok: true }`, so the corruption is invisible until a restore is attempted. (By contrast the server-backup path is safe: `src/utils/serverBackup.js:12-15` uses `Date.now()` in the filename.)
- **Suggested fix:** Add seconds + a random suffix to the filename (e.g. `YYYY-MM-DD-HHmmss-<random>.sql.gz`) and/or a process-wide in-flight flag / lockfile so a second concurrent run waits or fails loudly instead of sharing a path. Also unlink the partial file on the `fail()` path (see M-18) and verify the gzip (e.g. `gzip -t`) before logging success.
- **Breaking for 2.0.0:** No — filename format only; old files remain restorable.

---

## High

### H-01. JSON double-parse cluster — one bug class silently breaks ~20 read sites across the bot and dashboard
- **Severity:** High (broken features + silent data loss across the whole bot; the single biggest 2.0.0 item)
- **Root cause:** mysql2 returns MySQL `JSON` columns already parsed as JS values (verified in the installed driver, `node_modules/mysql2/lib/packets/packet.js` `parseJson()`, and by the repo's own 1.16.19 fix). Every site below calls bare `JSON.parse()` on such a value, which throws (`JSON.parse(['a','b'])` parses `"a,b"`; `JSON.parse({...})` parses `"[object Object]"`), and the `catch` silently substitutes an empty default. Stored data is intact in MySQL — only the read path is wrong.
- **Suggested fix (all sites):** one shared helper, e.g. `parseJsonColumn(value, fallback)` — return the value as-is when already an object/array, else `JSON.parse` the string in try/catch — used at every site below. Do not just wrap the unguarded sites in try/catch; that converts crashes into silent-dead-defaults.
- **Breaking for 2.0.0:** No — pure bug fix; stored data starts being honoured again.

| Site | Column (JSON type) | Failure mode | User impact |
|---|---|---|---|
| `src/utils/automod.js:122` `parseList` | `automod_settings.banned_words` / `exempt_roles` / `exempt_channels` (`sql/schema.sql:463-467`) | Always reads `[]` | Exempt roles/channels never exempt; any partial save via `setSettings` permanently deletes the saved lists |
| `src/utils/guildSettings.js:147,169,196,205` | `server_stats_channels`, `level_roles`, `media_channels`, `streak_milestone_bonuses` (`sql/schema.sql:66,75,92,94`) | Always empty/default | Level-up role rewards never granted (and level-up announcement never fires); stat channels never update; media auto-threads never fire; next settings save persists the reset |
| `src/utils/lottery.js:205` (draw), `:130` (dup check) | `lottery_tickets.numbers`, `lottery_draws.winning_numbers` (`sql/premium.sql:281-300`) | `matchCount` always 0; dup check always misses | Weekly draws can never pay a winner (jackpot kept by the house; draw can't be re-run); a second ticket buy charges the user, returns success, creates no ticket |
| `src/utils/inventory.js:209` `rollCrateContents` | `shop_items.crate_contents` (`sql/premium.sql:71-72`) | Always `[]` → `null` | `/open-crate` always says "no rewards configured", including the seeded default crates |
| `src/utils/applications.js:13,24,45`; `src/dashboard.js:2256,2288`; `dashboard/views/settings.ejs:820` | `application_forms.questions`, `applications.answers` (`sql/schema.sql:358,373`) | Always `[]` | Forms have no questions; review queue shows no answers |
| `src/utils/customEmbeds.js:34,43`; `src/dashboard.js:1326`; `dashboard/views/settings.ejs:1381` | `embeds.embed_json` (`sql/schema.sql:1373`) | Always `{}` | Built-embed edit form loads blank; saving it wipes the stored embed and patches the live Discord message to match |
| `src/utils/gameServers.js:160,179`; `src/utils/mcWidgets.js:39` | `game_servers.extra` (`sql/schema.sql:269`) | **Unguarded throw** (no try/catch) | `/serverstatus` and the game-server checker throw; widgets never update |
| `src/utils/dailyTrivia.js:112`; `src/commands/fun/trivia-daily.js:38` | `trivia_daily.options_json` (`sql/schema.sql:964`) | Unguarded throw | Every daily-trivia answer errors; `/trivia-daily play` fails with generic error |
| `src/utils/wordle.js:68` | `wordle_games.guesses` (`sql/schema.sql:1300`) | Resets to `[]` on every load | A Wordle game never accumulates guesses; player can guess forever, never loses |
| `src/utils/musicPlaylists.js:27` `parseTracks` | `music_playlists.tracks` (`sql/schema.sql:942`) | Always `[]` | Playlist shows 0 tracks; `/playlist load` says "Playlist is empty" |
| `src/events/autorole.js:21` | `sticky_roles.roles` (`sql/premium.sql:214`) | Always `[]` | Sticky roles are never restored on rejoin |
| `src/commands/staff/error.js:15` | `error_logs.context` (`sql/schema.sql:433`) | `JSON.parse(object)` throws, swallowed | `/error` silently omits the Context section (use `src/utils/formatErrorContext.js`, as the dashboard does) |
| `dashboard/views/settings.ejs:1085,459` | `scheduled_messages.embed_json`, `music_playlists.tracks` | Always empty | Scheduled-message embed always shows "(embed)"; playlist track count always 0 |

Excluded from this finding (fixed separately as 1.17.0): `src/utils/polls.js:50-51` and `src/dashboard.js:863-864` (polls `options`/`votes`/`final_counts`) — see "Verified but fixed in 1.17.0" below. Safe patterns already in the repo (do not "fix" these): `src/utils/tickets.js:81`, `src/utils/guildSettings.js:160,223,234`, `src/utils/translate.js:103-138`. One residual check: confirm live column types with `SHOW COLUMNS FROM <table>` on the production DB — the schema files declare JSON, and the live poll bug (votes never saved) proves the production DB behaves as MySQL 8 for at least `polls`.

### H-02. Scheduler marks messages/reminders sent even when delivery failed — silent loss
- **Severity:** High
- **File:** `src/utils/scheduler.js:17-40` (scheduled messages), `:42-67` (reminders)
- **What is wrong:** `checkDue()` marks every due row `sent = 1` unconditionally, after a `try/catch {}` that swallows send failures. A scheduled message whose channel was deleted, whose send throws, or whose `embed_json` fails `EmbedBuilder.from()` is still marked sent and never retried. A reminder is likewise marked sent when the DM fails and there is no `channel_id` fallback (`delivered` stays `false`, line 64 still runs the UPDATE). No error log row is written for it.
- **Evidence:** `try { ... channel.send(...) ... } catch {}` followed by `await db.query('UPDATE scheduled_messages SET sent = 1 WHERE id = ?', [row.id]);` — same shape for reminders.
- **Suggested fix:** Only mark `sent = 1` when delivery actually succeeded. On failure, leave `sent = 0`, record a `last_error` / retry counter (or a dead-letter state after N attempts), and log via `errorLogger`.
- **Breaking for 2.0.0:** No.

### H-03. errorLogger's DB backfill is dead code for insert failures — dashboard-visible error rows are silently dropped
- **Severity:** High
- **File:** `src/utils/errorLogger.js:150-159` (`log()`), `:168-182` (`flushQueue()`), relying on `src/utils/database.js:250-258` (`query()`)
- **What is wrong:** The header comment promises entries are "queued in memory for backfill: the queue is retried every 60s". That only works when the DB is *down* (`db.isEnabled()` false → `log()` pushes to `retryQueue`). When the DB is up but an individual `INSERT INTO error_logs` fails, `insertDb()` calls `db.query()`, which catches the error and returns `null` instead of throwing — so `insertDb()` never throws, `log()`'s `catch { retryQueue.push(entry) }` never runs, and the entry is dropped from the DB copy with no retry. The file copy in `logs/bot-errors.log` survives, so this is loss of the dashboard-visible copy, not total loss — but the Staff Errors page silently goes missing rows exactly when errors are being recorded.
- **Suggested fix:** Make `insertDb()` use `db.queryDetailed()` and check its `error` field (or check the `null` return, distinguishing "disabled" via `db.isEnabled()`), and push to `retryQueue` on failure.
- **Breaking for 2.0.0:** No.

### H-04. Trade and blackjack buttons are dead — handlers registered under event names Discord never emits
- **Severity:** High (two features fully broken end-to-end)
- **File:** `src/events/tradeInteraction.js:22`, `src/events/blackjackInteraction.js:27`
- **What is wrong:** both files export `name: 'tradeInteraction'` / `name: 'blackjackInteraction'`. `src/handlers/eventHandler.js:21` auto-loads every file in `src/events/` and does `client.on(event.name, ...)` — so the bot listens for client events literally called `tradeInteraction` and `blackjackInteraction`, which discord.js never emits. Nothing else requires these modules and nothing ever `emit()`s those names. Every other button handler correctly uses `name: Events.InteractionCreate`. The buttons themselves exist (`src/commands/economy/trade.js:80-84`, `src/commands/casino/blackjack.js:10-14`), so users click, Discord shows "This interaction failed" after 3 s, and no swap or card is ever processed. (The swap code in `src/utils/trading.js` is sound — it just never runs.)
- **Suggested fix:** Change both `name:` values to `Events.InteractionCreate` (blackjackInteraction.js also needs to import `Events`). At the same time fix the latent follow-on: `tradeInteraction.js` confirm uses a stale `trade` object and, on a failed second confirm, unconditionally runs `UPDATE trades SET status='cancelled'`, which would overwrite a just-completed trade — re-read status (or check `affectedRows` on a conditional `UPDATE ... WHERE status='accepted'`) first.
- **Breaking for 2.0.0:** No.

### H-05. Ticket ratings never save — buttons live in a DM where `guildId` is null, violating the NOT NULL column
- **Severity:** High (the whole 1.8.2 ratings feature is silently dead)
- **File:** `src/utils/ticketRatings.js:27-46`, `src/events/ticketRatingInteraction.js:15-31`, schema `sql/schema.sql:1382-1390`
- **What is wrong:** `promptRating` DMs the ticket creator with `trating:<ticketId>:<n>` buttons. A button click in a DM has `interaction.guildId === null`. The handler passes that straight through: `ratings.saveRating(ticketId, interaction.guildId, ...)`, which INSERTs `guild_id = NULL` into `ticket_ratings`, where `guild_id` is `NOT NULL`. The INSERT fails, `db.query()` swallows it, the handler's `.catch(() => null)` swallows it again — and the user still gets "Thanks for rating!". `/ticket-ratings` and the Staff → Tickets dashboard page will always show "No ratings yet". Secondary: the handler never verifies the clicker is the ticket's creator — anyone who guesses `trating:<id>:<n>` could insert a rating for a ticket that isn't theirs.
- **Suggested fix:** Resolve the ticket's `guild_id` from the `tickets` table by `ticketId` inside `saveRating`/the handler, and check the clicker matches `ticket.user_id`.
- **Breaking for 2.0.0:** No.

### H-06. `/pay` transfer is not atomic — concurrent pays can overdraw, and a failure between the two legs loses coins
- **Severity:** High
- **File:** `src/utils/economy.js:38-66` (`transfer`)
- **What is wrong:** the balance check is a separate read, then two bare `UPDATE`s run outside any transaction, with no `balance >= ?` guard on the debit leg. Two concurrent `/pay`s that each pass the check can both debit, driving the sender negative. If the second UPDATE (or either audit INSERT) fails, the coins vanish from the sender without reaching the recipient — `db.query()` swallows the error, so `transfer` still returns `{ ok: true }`. The codebase already has the right tool (`db.withTransaction`, used correctly by `src/utils/trading.js:executeTrade`) and the right pattern (guarded `UPDATE ... WHERE balance >= ?` with an `affectedRows` check, as in `src/utils/lottery.js:buyTicket`).
- **Suggested fix:** Move the transfer into `db.withTransaction` with `SELECT ... FOR UPDATE` on both rows (as trading does) or guarded UPDATEs, and return failure if any leg affects 0 rows.
- **Breaking for 2.0.0:** No.

### H-07. Heist buy-in is taken before the fallible steps, and is never refunded when they fail
- **Severity:** High
- **File:** `src/utils/heist.js:32-60` (`startHeist`)
- **What is wrong:** the bet is deducted (`addCoins(..., -bet, ...)` ~line 43) and the 1-hour cooldown set *before* the `INSERT INTO heists` and before `interaction.channel.send(...)` posts the join message. Either later step can fail — the INSERT returns `null` on any DB error (`db.query` swallows), and `channel.send` throws on missing permissions — and both failure paths just `return { ok: false, error }` with no refund. Also, `addCoins` returns the result of `getBalance`, which is truthy even when the debit UPDATE failed (see M-08), so the `!deducted` guard rarely fires. A restart during the 60-second forming window has the same effect: `activeHeists` is in-memory only, so the heist row stays `forming` forever and buy-ins are never resolved or refunded.
- **Suggested fix:** Insert the heist row and post the message first, deduct the bet last (or refund + clear cooldown on any failure after the debit); persist enough state to resolve/refund orphaned `forming` heists on startup.
- **Breaking for 2.0.0:** No.

### H-08. Quest rewards can be claimed twice — the claim INSERT is unchecked
- **Severity:** High
- **File:** `src/utils/quests.js:129-144` (`claimQuest`)
- **What is wrong:** the duplicate-claim guard is a read-then-insert with no verification: the `INSERT INTO user_quests` relies on the PK `(guild_id, user_id, quest_id, quest_date)`, but its result is never checked — `db.query()` returns `null` on the PK violation and execution continues straight into `addCoins` and `awardQuestXp`. Two concurrent `/quest claim` invocations (same quest, or `claim all` racing a single claim) both pass the `claimed` check and both pay coins + XP.
- **Suggested fix:** Use `queryDetailed` (or check the INSERT's `affectedRows`) and abort the reward when the insert affects 0 rows — or do the claim + reward inside `db.withTransaction`.
- **Breaking for 2.0.0:** No.

### H-09. Antinuke executor lookup falls back to the wrong person — an innocent user can be blamed for someone else's deletions
- **Severity:** High
- **File:** `src/events/antinukeEvents.js:31-32`
- **What is wrong:** `resolveExecutor()` prefers an audit entry whose target matches, but if none matches it falls back to the freshest entry of that type regardless of target: `const chosen = match || fresh[0]; return chosen?.executor?.id || null;`. Audit entries lag a few seconds, so during two near-simultaneous deletions the second event's entry is usually not written yet — the fallback attributes the second deletion to the *first* deleter. The same fallback fires on `GuildMemberRemove`: a voluntary leave within 30 s of an unrelated kick is counted as another kick by that kicker (`antinukeEvents.js:96-103`). Repeated misattribution can push an innocent admin/mod over the threshold and get them kicked/banned by `takeAction`. Contrast with the shared resolver `src/utils/resolveActor.js:34-38`, which only returns an entry whose `target.id` matches and otherwise returns `'unknown'` — and the file header (`antinukeEvents.js:5-13`) claims "the bot never guesses who to punish", which the fallback contradicts.
- **Suggested fix:** Delete the fallback — return `match?.executor?.id || null`, exactly like `resolveActor`. Accept the false negative over the false positive.
- **Breaking for 2.0.0:** No.

### H-10. Antinuke counts legitimate moderation as a raid — a mod banning/kicking spammers or cleaning up channels can be antinuked
- **Severity:** High
- **File:** `src/events/antinukeEvents.js:40-48, 60-103`; `src/utils/antinuke.js:120-137` (`takeAction` only exempts owner, bot, whitelisted roles)
- **What is wrong:** every `ChannelDelete`, `ChannelCreate`, `GuildRoleDelete`, `GuildBanAdd` and `MemberKick` counts toward the 60 s threshold (default 5) with no exemption for a human moderator doing their job. A mod banning 5 raid accounts, kicking 5 spammers, or deleting 5 channels during a cleanup hits the threshold and is themselves kicked (default action) or banned. The only escape is pre-whitelisting their role — nothing checks `Administrator` / `ManageChannels` / `BanMembers` on the executor.
- **Suggested fix:** In `handleDestructive`/`takeAction`, skip executors holding `Administrator` (or the specific relevant permission) unless over a much higher threshold, or warn at setup time when no role is whitelisted. At minimum, do not count `GuildBanAdd`/`MemberKick` events whose executor holds `BanMembers`/`KickMembers` toward the same threshold as channel/role destruction.
- **Breaking for 2.0.0:** No.

### H-11. /ban, /kick and /timeout enforce only the *bot's* hierarchy, not the invoker's — a lower mod can action someone above them
- **Severity:** High
- **File:** `src/commands/moderation/ban.js:16-17` (`member.bannable` only); `src/commands/moderation/kick.js:16` (`member.kickable` only); `src/commands/moderation/timeout.js:17` (`member.moderatable` only)
- **What is wrong:** Discord's `setDefaultMemberPermissions` gates only the permission bit, not role position. The bot checks `bannable`/`kickable`/`moderatable`, which test the *bot's* role position. So a moderator whose top role sits below an admin's can ban/kick/timeout that admin as long as the bot's role is above them both. The warn-threshold auto-actions in `src/commands/moderation/warn.js:35-44` have the same gap.
- **Evidence:** the correct pattern already exists in the same codebase — `src/commands/moderation/tempban.js:36-42`:
  ```js
  if (interaction.user.id !== interaction.guild.ownerId
    && member.roles.highest.position >= invoker.roles.highest.position) {
    return interaction.reply({ embeds: [errorEmbed('Tempban failed', 'That member has a higher or equal top role than you.')] });
  }
  ```
- **Suggested fix:** Copy the tempban hierarchy check into ban/kick/timeout (and the warn-threshold branches), with the guild-owner exemption.
- **Breaking for 2.0.0:** No.

### H-12. Verification reports success and logs "granted" even when the role add actually failed
- **Severity:** High
- **File:** `src/utils/verification.js:39-48`
- **What is wrong:**
  ```js
  await member.roles.add(role).catch(() => null);
  if (db.isEnabled()) {
    await db.query('INSERT INTO verification_logs ...', [member.guild.id, member.id, mode, 'granted']);
  }
  return { ok: true, role };
  ```
  The `.catch(() => null)` swallows the failure (bot role below the verification role, missing Manage Roles, role deleted between the cache check and the add), then the function unconditionally returns `ok: true` and writes a `granted` audit row. Both callers (`src/events/verificationInteraction.js` button path and `answerCaptcha`) then tell the user "You're verified" while the user has no role and still cannot chat — and the log says the opposite.
- **Suggested fix:** Capture the result of `member.roles.add()`; on failure return `{ ok: false, reason: '…' }` and log status `'failed'`, not `'granted'`. Do not reply success.
- **Breaking for 2.0.0:** No.

### H-13. Discord 429 (rate-limit) lead — mechanism CONFIRMED, occurrence UNCONFIRMED
- **Severity:** High
- **File:** `src/utils/resolveActor.js:32-40` (up to 2 `fetchAuditLogs` per call, fixed 1.5 s retry); `src/events/messageLog.js:43-52` (`resolveDeletedBy` runs it twice); `src/events/memberLogEvents.js:47-61` (up to 2 calls per `GuildMemberUpdate`); `src/events/guildMemberRemove.js:18` + `src/events/antinukeEvents.js:23` (duplicate fetches for one event)
- **What is wrong:** audit-log reads are the rate-limit hotspot, with no caching, coalescing, or 429/backoff handling anywhere in the audit path. One self-deleted message costs **4** `fetchAuditLogs` calls: `resolveDeletedBy` tries `MessageDelete` (2 attempts: immediate + 1.5 s retry, because no entry exists for a self-delete), then `MessageBulkDelete` (2 more) before concluding "the author deleted their own message" — and the log post is delayed ~3 s meanwhile. One member update with both a timeout and a role change costs 4 fetches. One kick costs 3 fetches for the same event (`guildMemberRemove.js` + antinuke `resolveExecutor` + the member-log path); one ban costs 3 the same way. `resolveActor` retries on *any* no-match, including the common no-entry cases, and nothing in the repo handles HTTP 429 / `retry_after` (grep for `429|rateLimit|retryAfter|backoff` across the audit-log files returns nothing except the fixed 1.5 s `retryDelayMs`). All per-event, uncached, sequential-before-log-post — a raid, mass role change, or purge-adjacent delete burst multiplies them.
- **What is UNCONFIRMED:** that a 429 has actually been hit in production. The repo's `logs/bot-errors.log` contains no 429 / rate-limit entry (though the local log may not be the production log, so absence there is weak evidence).
- **What would confirm it:** a production `error_logs` / `logs/bot-errors.log` entry with status 429 or `RateLimitError` naming `fetchAuditLogs`.
- **Suggested fix:** (a) coalesce: one `fetchAuditLogs` per gateway event shared by all listeners (or a short-lived cache keyed by guild+type, e.g. 2–5 s); (b) don't retry when the first fetch succeeded but found nothing *and* the event type cannot have an entry (self-delete); (c) honour 429 `retry_after` instead of the fixed 1.5 s retry; (d) make the log post not block on the actor lookup (post with "unknown", then edit if the retry resolves).
- **Breaking for 2.0.0:** No.

### H-14. Server-backup restore never restores the settings it claims to back up
- **Severity:** High (broken feature — restore silently does less than the backup promises)
- **File:** `src/utils/serverBackup.js:63-136` (`restoreBackupViaApi`), `:138-192` (`restoreBackup`)
- **What is wrong:** `snapshotData` (`:18-40`) stores `settings: settings || {}` (the full `getGuildSettings` object) in the backup file, and both `/serverbackup create` and the dashboard ("roles, channels, and bot settings saved") tell the user settings are included. Neither restore function ever reads `data.settings` or calls `setGuildSettings` — they only create/update roles and channels. A restore after a settings wipe therefore restores structure but leaves all bot settings at their (possibly wrong) current values, with a success message.
- **Suggested fix:** On restore, apply `data.settings` via `setGuildSettings(guildId, data.settings)` (whitelisting known keys), or stop claiming settings are backed up.
- **Breaking for 2.0.0:** No — additive behaviour; note in changelog that restores now also apply settings.

### H-15. Setup-wizard auth bypass — `isLocalRequest` trusts the spoofable `Host` header and `X-Forwarded-For`
- **Severity:** High (unauthenticated full config write, first-run window)
- **File:** `src/dashboard.js:58` (`app.set('trust proxy', 1)`), `:141-145` (`isLocalRequest`), `:165-185` (`requireSetupAccess`)
- **What is wrong:**
  ```js
  function isLocalRequest(req) {
    const ip = req.ip || req.socket?.remoteAddress || '';
    return ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'].includes(ip) || req.hostname === 'localhost';
  }
  // requireSetupAccess: if (isLocalRequest(req)) { req.session.setupAuthorized = true; return next(); }
  ```
  `req.hostname` is derived from the `Host` header, which any remote client controls — sending `Host: localhost` passes the check. With `trust proxy: 1`, `req.ip` is likewise derived from `X-Forwarded-For`, so `X-Forwarded-For: 127.0.0.1` also passes. While `setupNeeded()` is true (first run, before `setupComplete`), that grants the whole wizard with no token: every `/setup/:step` POST, `/setup/api/test-discord`, `/setup/api/test-db`, and `POST /setup/finish` (`:336-365`), which writes `config.json` — bot token, client secret, DB password, session secret. The one-time token (`issueSetupToken`, `:153-164`, 0600 file, single-use) is sound; the local bypass defeats it for anyone who can reach the dashboard during the first-run window.
- **Suggested fix:** Base "local" on `req.socket.remoteAddress` only (never `req.ip`/`req.hostname` when a proxy is trusted), or drop the local bypass entirely and require the token always.
- **Breaking for 2.0.0:** No in a major — first-run local setup would need the printed token, which is already the documented path.

### H-16. Staff embed-creator crashes for local accounts *after* the message is sent — user is told it failed
- **Severity:** High (broken feature for local staff/admin logins; invites duplicate sends)
- **File:** `src/dashboard.js:3257` (`POST /api/staff/embed-creator`); contrast `:1372` (per-guild version) and `src/utils/dashboardAuth.js:125-131` (local login deletes `req.session.user`)
- **What is wrong:** the route is gated by `requireStaffWrite`, which admits local accounts — but `handleLocalLogin` does `delete req.session.user`, so `req.session.user.id` throws `TypeError` for any local staff/admin. The Discord message has already been posted by then, but the handler falls into `catch` and returns 400 "Discord refused the send", so the user retries and posts duplicates, and no audit row is written. Every other staff route uses `actorId(req)` (which handles `local:<id>`) or wraps the audit in `.catch(() => {})` — this one call site is the outlier.
- **Suggested fix:** Use `actorId(req)` here, as the surrounding staff routes do.
- **Breaking for 2.0.0:** No.

### H-17. Saving Translate settings wipes the watched-channel list
- **Severity:** High (settings save drops fields)
- **File:** `dashboard/views/settings.ejs:70-84` (single-select `channelId`); `src/dashboard.js:1691-1705` (`POST /api/guilds/:id/translate-settings`); `src/utils/translate.js:143-158` (`saveTranslateSettings`)
- **What is wrong:** `translate_settings.channels_json` is a multi-channel list, but the dashboard form offers a single `<select name="channelId">` (label: "Watched channel (add more with `/translate-setup`)"). The route replaces the whole list with whatever that one picker holds. If the guild has 2+ watched channels, only the one shown selected survives; if the picker sits on "— none —" (the first option, which is the default whenever the stored list has more than one entry, since a single-select can only show one), the save writes `channels: []` and **all** watched channels are dropped — e.g. merely toggling auto-translate on/off. The "add more with /translate-setup" note does not warn that saving here deletes the rest.
- **Suggested fix:** Make the picker a `multiple` select sent via `getAll` (as the autopublish form does), or have the route preserve the stored list when `body.channels` is absent and only replace it when an explicit list is supplied.
- **Breaking for 2.0.0:** No.

### H-18. Global ticket ping roles (1.16.21): multi-select collapses to the last role only
- **Severity:** High (settings save drops fields — silent; affects the just-built 1.16.21 feature, not yet deployed)
- **File:** `dashboard/public/app.js:77-89` (`formToJSON`); `dashboard/views/settings.ejs:297-299`; `src/dashboard.js:965-967`
- **What is wrong:** The Tickets tab has `<input type="hidden" name="ticketPingRoleIds" value="">` followed by `<select name="ticketPingRoleIds" multiple>`. The form is a plain `<form method="post" action="/api/guilds/:id/settings">` with no `data-plain-submit`, so the generic `bindApiForms`/`formToJSON` path intercepts it, and `FormData.forEach` overwrites duplicate keys: `new FormData(form).forEach((v, k) => { data[k] = v; })` — a multi-select's values arrive as repeated entries, so only the **last selected role** survives. The server then wraps that single string in an array (`:965-967`) and saves it as the whole list, returning `ok: true`. Selecting 3 ping roles silently saves 1. The codebase knows this: the autopublish form has a dedicated handler with the comment "the multi-select needs getAll — the generic form handler would keep only the last selected channel" (`dashboard/public/js/settings.js:259-264`), and the per-panel ping-roles and automod forms also use `getAll` — the global ticket ping-roles form is the one multi-select left on the generic path. (Verified against the live code: the form at `settings.ejs:286` has no `data-plain-submit`, and `app.js:93` intercepts every `form[action^="/api/"]` without it.)
- **Suggested fix:** Give the tickets settings form a dedicated handler using `fd.getAll(...)`, or fix `formToJSON` to accumulate repeated keys into arrays.
- **Breaking for 2.0.0:** No.

### H-19. Any staff member — including a read-only local Viewer — can download the full database backup
- **Severity:** High (privilege / exfiltration: whole DB, including local-account password hashes)
- **File:** `src/dashboard.js:2806-2812` (`GET /staff/backups/download/:filename`, `requireStaff`); `:1906-1913` (`GET /staff/serverbackups/download/:backupId`, `requireStaff`)
- **What is wrong:** Both download routes use `requireStaff`, which admits every Discord staff user **and** every local account including `viewer` (read-only by design, `src/utils/localAccounts.js:9-10`). A full `backups/*.sql.gz` dump contains every table — including `dashboard_accounts.password_hash` (scrypt hashes), all guild settings, tickets, applications, and user data. Downloading it is read-only in form but is a complete exfiltration of the bot's database by the lowest-privilege role, with no owner/admin gate and no audit row (unlike the mutations, which audit via `actorId`). Whether any viewer has actually downloaded a backup is UNCONFIRMED — the `staff_audit` table has no row for downloads, so even the log cannot answer this retroactively.
- **Suggested fix:** Gate both downloads on `requireOwner` (or at least `requireAdmin`), and audit the download.
- **Breaking for 2.0.0:** Behaviour change for non-owner staff, but that is the point of a major; document it.

### H-20. Giveaway checker can end the same giveaway twice (duplicate winner announcement + duplicate winner DMs)
- **Severity:** High
- **File:** `src/utils/giveaways.js:127-134` (`endGiveaway` flips status last; `startGiveawayChecker` 30 s `setInterval` with no in-flight guard)
- **What is wrong:** `checkEndedGiveaways` selects `status = 'active' AND ends_at <= NOW()` and `endGiveaway` only runs `UPDATE giveaways SET status = 'ended'` at the very end, after fetching the channel, posting the winner announcement, and fetching + DMing every winner. If an `endGiveaway` run takes longer than the 30 s interval (slow Discord API, several winners), the next tick re-selects the same still-`'active'` giveaway and announces/DMs the winners a second time. The same race exists with a manual `/giveaway end` running while a checker tick is in flight.
- **Suggested fix:** Claim the giveaway first with an atomic `UPDATE giveaways SET status = 'ended' WHERE id = ? AND status = 'active'` and proceed only if `affectedRows === 1`; plus a module-level in-flight guard in the checker.
- **Breaking for 2.0.0:** No.

### H-21. Giveaway double-click tells the user they entered when they did not
- **Severity:** High
- **File:** `src/events/giveawayInteraction.js:44-50`
- **What is wrong:** Entry is check-then-insert: `SELECT 1 FROM giveaway_entries ...` then a bare `INSERT`. Two near-simultaneous clicks both pass the `SELECT`, one `INSERT` hits the `PRIMARY KEY (giveaway_id, user_id)` (`sql/schema.sql:229-234`) and fails with `ER_DUP_ENTRY` — but `db.query()` swallows all errors and returns `null`, the handler never checks the result, and it proceeds to compute bonus entries and reply "Entered!" with a success embed. The user is not in the draw and has no way to know.
- **Suggested fix:** Use `db.queryDetailed()` for the insert and, on duplicate-key error, reply "Already entered"; or `INSERT ... ON DUPLICATE KEY UPDATE` and check `affectedRows`.
- **Breaking for 2.0.0:** No.

### H-22. Daily-trivia first-correct race pays two winners 50 coins each
- **Severity:** High
- **File:** `src/utils/dailyTrivia.js:105-130` (`answerDaily`)
- **What is wrong:** `answerDaily` is check-then-act with no atomic claim: it reads the row, returns early only if `row.winner_id` is already set, then unconditionally runs `UPDATE trivia_daily SET winner_id = ? WHERE guild_id = ? AND date = ?` (no `AND winner_id IS NULL`), then unconditionally increments `trivia_scores` and `addCoins(..., 50, ...)`. Two users clicking the correct answer at the same moment both read `winner_id = NULL`, both get paid, both are told they won; the posted message ends up naming whichever edit landed last.
- **Suggested fix:** `UPDATE trivia_daily SET winner_id = ? WHERE guild_id = ? AND date = ? AND winner_id IS NULL` and only pay/score when `affectedRows === 1`.
- **Breaking for 2.0.0:** No.

### H-23. Error-log rows #222 and #262 ("Unknown interaction") — mechanism CONFIRMED, exact trigger UNCONFIRMED
- **Severity:** High
- **File:** `src/handlers/eventHandler.js:21`; `src/events/ticketInteraction.js`; `src/events/heistInteraction.js:10-14`; `src/events/blackjackInteraction.js:23-27`; `index.js:20-21`
- **What is wrong:** There is no global try/catch around event listeners. `eventHandler.js:21` registers every event as `client.on(event.name, (...args) => event.execute(...args, client))` with no error handling. Any rejection thrown out of an `InteractionCreate` listener becomes an unhandled promise rejection, and `index.js:20-21` logs those as `Unhandled rejection: <message>` / `Uncaught exception: <message>` via `errorLogger.log`. A discord.js `DiscordAPIError` with code 10062 has message `Unknown interaction`, so a row reading `Unhandled rejection: Unknown interaction` is exactly what a stale/expired interaction produces. The in-scope listeners that can throw 10062 uncaught, because they do Discord work **before** acknowledging and have **no** try/catch: `ticketInteraction.js` (whole `execute()` has zero try/catch; `showModal`, `reply`/`deferReply`/`editReply` all run after DB round-trips — if the DB is slow the 3-second interaction window expires first); `heistInteraction.js:10-14` (`joinHeist()` does several DB reads/writes before the first `reply`, none of the three `interaction.reply(...)` calls has a `.catch()`); `blackjackInteraction.js` `settle()` (lines 23-27, unguarded `interaction.update(...)` after a slow payout DB call). By contrast `ticketRatingInteraction.js` is safe (every reply/showModal has `.catch(() => {})`) and `interactionCreate.js` (slash commands) catches handler errors with `.catch(() => {})`. The **dead** handlers (H-04) **cannot** have produced these rows: a `trade:` or `blackjack:` button click is never acknowledged by any listener, so Discord shows "interaction failed" client-side and nothing is logged server-side.
- **What would confirm the exact trigger:** the rows' stored stacks — `SELECT message, stack, context, command_name, created_at FROM error_logs WHERE id IN (222, 262)`. The stack will name the file/line (expected: one of the three files above). The log file on disk (`logs/bot-errors.log`) does not contain these rows, and the DB was not queried for this audit. Other `InteractionCreate` listeners outside the audited set share the same missing-catch shape, so attribution to tickets/heist/blackjack is plausible, not proven.
- **Suggested fix:** Wrap `event.execute(...)` in `src/handlers/eventHandler.js` in try/catch (log via `errorLogger`, then best-effort `interaction.reply/followUp` guarded by `interaction.replied/deferred` and `.catch(() => {})`); plus add `.catch(() => {})` / acknowledgement-first ordering in the three files above.
- **Breaking for 2.0.0:** No — pure hardening, no behaviour change for working paths.

---

## Medium

### M-01. Consolidated parent commands are DM-usable and the permission gate is skipped in DMs — every perm-gated command is offered in DMs and then fails with a generic error
- **Severity:** Medium
- **File:** `src/handlers/consolidate.js:228-240` (parent JSON has no `dm_permission`), `:262-266` (permission check)
- **What is wrong:** `buildConsolidated()` builds each parent as `{ name, description, type, options }` and deliberately strips `dm_permission` from children — so parents default to Discord's `dm_permission: true` and appear in users' DMs. In a DM `interaction.memberPermissions` is `null`, so the router's guard `if (child.perms && interaction.memberPermissions && !interaction.memberPermissions.has(child.perms))` short-circuits and the check is skipped. The child then crashes on the missing guild — e.g. `src/commands/moderation/ban.js:22` does `interaction.guild.members...` on `null` → `TypeError`, caught by `interactionCreate.js` as a generic "Command error". No privilege escalation was found (guild-dependent children cannot act without a guild), but users are offered moderation/setup commands in DMs that can never work, and the failure message gives no hint why.
- **Suggested fix:** Set `dm_permission: false` on consolidated parents (and confirm the standalone commands that should stay DM-usable keep theirs), and/or add an explicit `if (!interaction.guild)` guard in the parent router returning a clear "server only" reply before the permission check.
- **Breaking for 2.0.0:** No.

### M-02. `database.js` warns about a DB failure exactly once, then fails silently forever
- **Severity:** Medium
- **File:** `src/utils/database.js:11,250-258`
- **What is wrong:** `query()` logs the first failure and sets module-level `warned = true`; every later failure returns `null` with no log at all, for the lifetime of the process. Combined with H-03, a degraded database (intermittent failures, a dropped table, a permissions change) becomes invisible after the first incident: command logging, stats, toggles, and error-log inserts all silently no-op. There is no periodic re-warning, no counter, and no health signal.
- **Suggested fix:** Re-warn periodically (e.g. at most once per hour, or on error-count milestones) and/or surface DB health on the health endpoint / dashboard status. Keep the "don't spam the log every query" intent with a throttle, not a permanent latch.
- **Breaking for 2.0.0:** No.

### M-03. Session-secret fallback `'dev-only-change-me'` is used silently — the startup warning does not fire for a missing/empty secret (known lead CONFIRMED)
- **Severity:** Medium
- **File:** `src/dashboard.js:67` (fallback), `:77-79` (warning)
- **What is wrong:** `secret: (config.dashboard && config.dashboard.sessionSecret) || 'dev-only-change-me'` falls back to a publicly-known string (it is in this repo) whenever `sessionSecret` is missing or empty, and the warning only fires when the value contains `'CHANGE_ME'` — which the fallback string does not (`'dev-only-change-me'` has no uppercase `CHANGE_ME` substring, and `''` does not either). The documented default in `config.example.json:50` (`CHANGE_ME_TO_A_LONG_RANDOM_STRING`) *does* trigger the warning, so the check works for the example value but not for the actual fallback path. Impact is bounded: sessions are server-side (MySQL store or MemoryStore), so knowing the signing secret alone does not let an attacker forge session *contents* — the session id still has to exist in the store. The concrete risk is a weak, public, long-lived signing secret plus zero operator signal that the dashboard is running on it. The setup wizard (`dashboard.js:342`) already generates a random secret (`crypto.randomBytes(32)`) when saving config, so fresh wizard installs are not affected — this bites hand-edited/older `config.json` files that lack the key.
- **Suggested fix:** Warn (loudly) whenever the effective secret is the fallback — i.e. test the resolved value, not the configured one — and refuse to start the dashboard on a public interface with the fallback secret. Best: fail startup unless a secret of adequate length is configured, with the wizard as the way to generate one.
- **Breaking for 2.0.0:** No for the warning; failing startup on the fallback would be a deliberate breaking change for anyone currently (unknowingly) running on it — flag it in release notes if adopted.

### M-04. Scheduler runs once per shard with no claim — duplicate scheduled messages/reminders once the bot shards past 1
- **Severity:** Medium (latent — not live at current scale)
- **File:** `src/utils/scheduler.js:9,62-66`, `src/events/premiumReady.js:25`
- **What is wrong:** `startScheduler()` is started from the per-shard `ClientReady` handler (`premiumReady.js`), guarded only by a per-process `started` flag. Each shard worker is a separate process running its own 1-minute `checkDue()` loop, and claiming a due row is a non-atomic SELECT-then-UPDATE: two shards can both SELECT the same due rows and both send before either marks `sent = 1`. Today the bot is in 2 guilds so `sharding: auto` yields 1 shard and this cannot fire — but it will silently start double-sending scheduled messages and reminders the moment a second shard exists, with no code change in between.
- **Suggested fix:** Claim atomically (`UPDATE ... SET sent = 1 WHERE id = ? AND sent = 0` and send only when `affectedRows === 1`), or run the scheduler only on shard 0 (`client.shard.ids[0] === 0`).
- **Breaking for 2.0.0:** No.

### M-05. Startup has no per-starter isolation and global crash handlers only log — one bad starter (or one uncaught exception) can leave the bot half-started with no recovery
- **Severity:** Medium
- **File:** `src/events/ready.js:14-43`, `src/events/premiumReady.js:24-65`, `src/handlers/eventHandler.js:16-17`, `index.js:18-19`, `src/shardManager.js:13-14`
- **What is wrong:** Two linked gaps. (1) Concrete trigger (verified against the installed `node-cron`): `ready.js` calls `startBackupSchedule()` last; it only rejects a `backups.time` value whose parts are `NaN`, but `node-cron` throws on out-of-range values — `cron.schedule('99 25 * * *', …)` throws `99 is a invalid expression for minute`. So `backups.time: "25:00"` in `config.json` throws synchronously out of the `ClientReady` listener: an `uncaughtException` log row on every restart and daily backups silently never scheduled. (2) Structural: `premiumReady.js` runs 19 starters sequentially in an `async execute()` with no `try/catch` around any of them; one synchronous throw rejects the whole handler and skips every later starter. `eventHandler.js` invokes listeners with no `.catch`, so that rejection surfaces only as an `unhandledRejection`. And both `index.js` and `shardManager.js` register `uncaughtException`/`unhandledRejection` handlers that only log and never exit — the process lingers in an unknown state with no supervisor restart (screen, no pm2/systemd). That also defeats the one safety net that exists: `ShardingManager` defaults `respawn: true`, but respawn only happens when a shard process *exits* — a process that stays alive half-dead is never respawned.
- **Suggested fix:** Validate `backups.time` ranges (0–23 / 0–59) in `startBackupSchedule()` before calling `cron.schedule`, or wrap the call in `try/catch` with a warning. Wrap each starter in `ready.js`/`premiumReady.js` in its own `try/catch` so one failing subsystem cannot block the rest. For the global handlers, follow the Node convention for `uncaughtException`: log, then `process.exit(1)` and let the process manager respawn the shard (or document the deliberate choice to stay up).
- **Breaking for 2.0.0:** The validation/wrapping fixes are non-breaking. Changing the `uncaughtException` handler to exit *is* a behaviour change (the bot would restart instead of limping on) — intended, but call it out in release notes.

### M-06. Check-then-act races let balances go negative / rewards double-pay (daily, work, rob, casino, bank)
- **Severity:** Medium
- **File:** `src/commands/economy/daily.js`, `src/commands/economy/work.js`, `src/utils/robbery.js:62-84`, `src/utils/casino.js:placeBet` + `validateBet`, `src/utils/economy.js:moveToBank` / `moveFromBank`
- **What is wrong:** the same unguarded pattern as H-06, in five places: `/daily` reads `last_daily`, checks the 24 h cooldown, then `addCoins` + `UPDATE last_daily = NOW()` as separate statements — two concurrent invocations both pass the check and both pay (plus streak bonus, loot roll and milestone item). `/work`: identical shape with the 1 h `last_work` cooldown. `attemptRob`: reads the victim's balance, computes `stealAmount` from that stale read, then deducts/credits in two separate `addCoins` calls — two concurrent robs can take more than the victim holds; a failure between the legs creates or destroys coins. Casino: `validateBet` checks the balance, `placeBet` later deducts with a bare `balance = balance - ?`; the 5 s in-memory cooldown only throttles one process and one user at a time. `moveToBank` / `moveFromBank`: balance/bank check, then a bare two-column UPDATE.
- **Suggested fix:** Guarded single-statement updates (`UPDATE ... SET balance = balance - ? WHERE ... AND balance >= ?`, `UPDATE ... SET last_daily = NOW() WHERE ... AND (last_daily IS NULL OR last_daily <= NOW() - INTERVAL 24 HOUR)`) with `affectedRows` checks, as `lottery.js:buyTicket` already does for the debit.
- **Breaking for 2.0.0:** No.

### M-07. Ticket close has no status guard — double-close re-sends everything and re-arms the deletion timer
- **Severity:** Medium
- **File:** `src/utils/tickets.js:236+` (`closeTicket`), `src/events/ticketInteraction.js:112-118`, `src/commands/tickets/ticket-close.js`
- **What is wrong:** `closeTicket` never checks `ticket.status`. Closing an already-closed ticket re-generates and re-sends the transcript, re-sends the log-channel message with a second Reopen button, re-DMs the transcript to the creator, re-sends the rating prompt, and clears + re-sets the 60-second deletion timer — so a second close *extends* the channel's life instead of being a no-op. The modal-submit path (`ticket_close_modal`) also re-checks neither permission nor ticket state: the permission check happened when the Close *button* was clicked, and the modal submit trusts it.
- **Suggested fix:** At the top of `closeTicket` (and the modal handler), return early unless `ticket.status` is `open`/`claimed` — ideally with a conditional `UPDATE tickets SET status='closed' ... WHERE id=? AND status IN ('open','claimed')` and an `affectedRows` check so concurrent closes resolve to exactly one.
- **Breaking for 2.0.0:** No.

### M-08. Coin/XP debits are fire-and-forget — callers never verify the debit UPDATE succeeded (systemic; also covers unchecked INSERT results)
- **Severity:** Medium (systemic root cause; individual money impacts are H-06/H-07/H-08)
- **File:** `src/utils/economy.js:addCoins`, `src/utils/xpShop.js:buyShopRole`, `src/utils/inventory.js:buyItem`, `src/utils/workJobs.js:buyJob`, `src/utils/heist.js:joinHeist`; also `src/utils/suggestions.js:24`, `src/utils/applications.js:32,54`, `src/utils/bookmarks.js:13`, `src/utils/confessions.js:57`, `src/utils/countdowns.js:70`, `src/utils/customEmbeds.js:26`, `src/utils/leveling.js:92`, `src/utils/scheduledEvents.js:59`, `src/commands/giveaways/giveaway.js:45`, `src/commands/moderation/report.js:49-53`, `src/commands/staff/errors-clear.js:20-21`
- **What is wrong:** `db.query()` returns `null` on any SQL error, and `addCoins` does not check it — it returns `getBalance(...)`, which is a truthy object even when the debit UPDATE failed. Callers then proceed to grant the goods: `xpShop.js:44-47` runs an unchecked `UPDATE user_levels SET xp = ?`, then `member.roles.add(role)` with no try/catch — if the role add throws, the XP is gone and there is no role; if the UPDATE failed, the role is free. `inventory.js:buyItem` deducts via `addCoins`, then grants the role / adds the item without checking the debit landed. `workJobs.js:buyJob` deducts the unlock cost, then `setUserJob` — if that write fails, the coins are gone and the job is not unlocked. `heist.js:joinHeist`: `if (!deducted)` never fires for a failed debit (see H-07), so a joiner can be added to the crew without paying. The same unchecked-`insertId` shape elsewhere: callers read `res.insertId` off a `null` result and throw `TypeError` (`confessions.js:57`, `leveling.js:92`, `countdowns.js:70`, `scheduledEvents.js:59`), or report success while nothing was stored (`giveaway.js:45` replies "Giveaway started ... Giveaway ID: **undefined**" with an Enter button carrying `giveaway_enter:undefined`; `report.js` / `errors-clear.js` crash on a mid-flight DB failure instead of reporting "DB unavailable"). (The correct pattern exists in-repo: `src/utils/roleMenus.js:16` uses `rows?.insertId || null`.)
- **Suggested fix:** Make `addCoins` return success/failure based on the UPDATE's `affectedRows` (via `queryDetailed`), and have callers abort the grant when the debit fails. For `buyShopRole`, grant-then-charge ordering (as `roleshop.js` already does) or a refund on grant failure. Everywhere an `insertId` is used, null-check the result first and reply with a clean "Database unavailable / could not save" error.
- **Breaking for 2.0.0:** No.

### M-09. Birthday announcements and birthday-role cleanup can be silently lost for a whole day / forever
- **Severity:** Medium
- **File:** `src/utils/birthdays.js:48-103` (`checkBirthdays`)
- **What is wrong:** (a) The per-row loop has no try/catch: one row throwing (e.g. an unexpected settings/channel shape) aborts the loop, so the remaining birthdays that day are never announced — `announced_last_year` is never set, and `isBirthdayToday` is false tomorrow, so they are skipped for the year. (b) Role cleanup only ever looks at roles granted *yesterday* (`WHERE granted_on = ?`, yesterday's date, line 92): any day the cleanup pass is missed (bot down, restart, or the abort in (a)) leaves that birthday role on the member permanently — no later pass ever revisits older `granted_on` dates.
- **Suggested fix:** Wrap each row in try/catch (continue on error) and change cleanup to `WHERE granted_on <= <yesterday>` (or `< today`), so missed days self-heal.
- **Breaking for 2.0.0:** No.

### M-10. Closing a ticket deletes the channel even when the transcript failed — the record is unrecoverable
- **Severity:** Medium
- **File:** `src/utils/tickets.js:250-258` (`closeTicket`)
- **What is wrong:** Transcript generation is best-effort — the error is logged and `transcript` stays `null` — but closing continues unconditionally: the ticket row is marked `closed` with `transcript_path = NULL`, the log message says "Transcript unavailable", and the 60-second deletion timer is still armed. Once the channel is deleted there is no other copy of the conversation.
- **Suggested fix:** On transcript failure, either keep the channel (skip the deletion timer and surface "transcript failed — channel kept") or retry generation once before deleting. At minimum, do not arm the deletion timer when `transcript` is null.
- **Breaking for 2.0.0:** No — a behaviour change in a failure path only.

### M-11. Poll votes can be lost when two users vote at once (read-modify-write on the whole votes blob)
- **Severity:** Medium (masked today by the 1.17.0 poll bug; becomes live the moment that fix lands)
- **File:** `src/events/pollReactions.js:handleVote`, `src/utils/polls.js:saveVotes`
- **What is wrong:** Voting reads the whole `votes` JSON, mutates one key in memory, and writes the whole blob back (`UPDATE polls SET votes = ?`). Two concurrent votes both read the same pre-vote blob; the second write overwrites the first, silently dropping a vote.
- **Suggested fix:** Serialise per-poll writes (an in-memory per-message mutex) or update the JSON atomically in MySQL (`JSON_SET` / `JSON_REMOVE` on the `votes` column). Fix in 2.0.0 alongside the 1.17.0 poll fix, or it will surface immediately after 1.17.0 deploys.
- **Breaking for 2.0.0:** No.

### M-12. Server-restore role-overwrite remapping is dead code — snapshots never store the role id it matches on
- **Severity:** Medium (wrong behaviour on restore to a different guild / after role recreation)
- **File:** `src/utils/serverBackup.js:30-40` (snapshot role mapping — no `id` field), `:84-90` (`translateOverwrites` matches on `r.id`); same shape in the dashboard snapshot, `src/dashboard.js: ~1860-1875`
- **What is wrong:** `translateOverwrites` tries to map a stored overwrite's role id back to a role name via `data.roles.find((r) => r.name && String(r.id || '') === String(o.id))`, but `createBackup`/`snapshotData` store roles as `{ name, color, hoist, mentionable, permissions, position }` — there is no `id` to match, so `r.id` is always `undefined` and the lookup never hits. Restored channel overwrites therefore keep the stale source role ids: fine on an in-place restore (ids unchanged), wrong after roles were recreated with new ids or on restore into another guild (overwrites point at nonexistent/wrong roles, silently dropped or misapplied by Discord).
- **Suggested fix:** Store `id` on each snapshotted role (and user ids are already stored as-is).
- **Breaking for 2.0.0:** No — snapshot format gains a field; old snapshots still restore (lookup just keeps missing, as today).

### M-13. Invalid / out-of-range settings values are silently dropped but the save still reports success
- **Severity:** Medium (user believes a change was saved when it was ignored)
- **File:** `src/dashboard.js:977-979` (`warnThreshold`), `:981` (`embedColor`), `:1032-1034` (`welcomeMessage` length), `:2342` (automod `logChannelId`), `:2475` (premium `modlogChannelId`), log-channels POST (`: ~2380-2395`, unknown channel ids ignored)
- **What is wrong:** The settings/automod/premium/log-channels handlers validate by *omitting* the key from `patch` when the value is out of range or unknown, then return `{ ok: true }` (and the client toasts "Settings saved"). E.g. a `warnThreshold` of 200, an `embedColor` of `not-a-colour`, a `welcomeMessage` over 2000 chars, or a log-channel id for a channel the bot cannot see are all silently discarded with no error and no indication which field was rejected. Only a few fields return 400 (`ticketButtonLabel`, DJ-mode-without-role, live-template).
- **Suggested fix:** Collect rejected fields and return 400 (or 200 with a `warnings` list naming them), as `setIdentity` already does with its `warnings` array.
- **Breaking for 2.0.0:** No — error surface only; valid saves are unaffected.

### M-14. Settings setters report `saved: true` even when the DB write fails
- **Severity:** Medium (false success on DB errors)
- **File:** `src/utils/guildSettings.js: ~300-345` (`setGuildSettings`), `src/utils/premiumSettings.js:64-95`, `src/utils/automod.js: ~150-175`; `src/utils/database.js:260-270` (`query()` swallows errors → `null`)
- **What is wrong:** `db.query()` catches every error and returns `null`, and the setters never check the result — they return `{ saved: true }` whenever `db.isEnabled()` is true, even if the `INSERT … ON DUPLICATE KEY UPDATE` failed (missing column, bad value, dead connection mid-flight). The dashboard routes trust that flag (`src/dashboard.js: ~1080`: `if (!saved) return 503…`), so a failed write is reported to the user as saved. `queryDetailed()` exists precisely for callers that must distinguish failure from "no rows" — these setters do not use it.
- **Suggested fix:** Use `queryDetailed` (or check the `query()` result) in the three setters and return `saved: false` on error.
- **Breaking for 2.0.0:** No.

### M-15. Discord OAuth login has no `state` parameter, and the callback does not regenerate the session (login CSRF + session fixation)
- **Severity:** Medium
- **File:** `src/dashboard.js:482-496` (`/login/discord` builds the authorize URL with no `state`), `:498-526` (`/callback` sets `req.session.user` without `regenerate`); contrast `src/utils/dashboardAuth.js:94,125-131` (local login *does* regenerate, "fixation defence")
- **What is wrong:** Without `state`, an attacker can start a Discord OAuth flow for *their own* account and trick a victim's browser into completing it (`/callback?code=…`), logging the victim into the dashboard as the attacker (login CSRF) — subsequent guild actions then run under the attacker's identity. Separately, because `/callback` never regenerates the session id, a session id fixed before login stays valid after login. The local-login path already does the right thing; the Discord path does not.
- **Suggested fix:** Generate a random `state`, store it in the session, verify it in `/callback`, and call `req.session.regenerate()` before storing the Discord user (as `handleLocalLogin` does).
- **Breaking for 2.0.0:** No.

### M-16. No CSRF protection on any state-changing dashboard route, and no explicit `SameSite` on the session cookie
- **Severity:** Medium
- **File:** `src/dashboard.js:65-76` (rate limit + session config; no CSRF middleware anywhere — `grep -rn csrf dashboard/ src/` returns nothing); `cookie: { httpOnly: true, secure: 'auto', … }` with no `sameSite`
- **What is wrong:** Every POST/DELETE API (settings saves, deletes, restores, staff actions) relies solely on the session cookie. There is no per-form token, and `sameSite` is left unset, so the only defence is the browser's default (Lax) treatment of an unspecified `SameSite`. That blocks classic cross-site form POSTs in modern browsers, but it is implicit, not enforced, and offers nothing against same-site or top-level-GET attacks (see L-12) or a future browser default change.
- **Suggested fix:** Set `sameSite: 'lax'` (or `'strict'`) explicitly on the session cookie and add a CSRF token to state-changing forms/API calls.
- **Breaking for 2.0.0:** No for `sameSite: 'lax'` (matches current browser behaviour); CSRF tokens need the JS form layer updated in the same release.

### M-17. Login brute-force defences are bypassable via `X-Forwarded-For` spoofing, and the lockout is in-memory only
- **Severity:** Medium
- **File:** `src/dashboard.js:58` (`trust proxy: 1`), `:65` (global `rateLimit({ windowMs: 15*60_000, limit: 300 })`); `src/utils/localAccounts.js:177-215` (lockout `Map`, keyed `username|ip`, 5 failures → 15 min)
- **What is wrong:** Both the rate limiter and the lockout key off `req.ip`, which under `trust proxy: 1` comes from `X-Forwarded-For` — an attacker can rotate the apparent IP per request and defeat both the 300/15-min limit and the 5-attempt lockout. The lockout also lives in a process-local `Map`, so a dashboard restart clears all lockouts, and there is no stricter per-route limit on `POST /login/local` or `/callback` beyond the shared 300-request budget. The lockout design itself is good (generic error, dummy-hash timing defence, `dashboardAuth.js: ~100-120`); the keying and storage undermine it.
- **Suggested fix:** Key rate limiting/lockout off the socket address (or the trusted proxy's value, not a client-supplied header) and/or persist lockouts in MySQL; add a tighter limit on the login routes.
- **Breaking for 2.0.0:** No.

### M-18. A failed DB backup leaves a partial `.sql.gz` on disk that looks like a real backup
- **Severity:** Medium (a corrupt file masquerades as a backup until restore time)
- **File:** `scripts/backup-db.js:79-95` (`fail()`), `:106-135` (`checkDone`)
- **What is wrong:** On a stream failure (`fail()` — gzip error, write error, `mysqldump` failing to start) the code kills the dump, destroys the streams, logs the failure and resolves `{ ok: false }` — but never unlinks `outPath`. Only the `mysqldump`-nonzero-exit path in `checkDone` (`:120`) unlinks. The partial file stays in `backups/`, is listed on the Staff Backups page (`src/dashboard.js:2780-2805`) and is downloadable as if valid. (The same minute-filename collision in C-01 makes this worse: a failed run's partial file can be the file a concurrent successful run then appends to.)
- **Suggested fix:** `fs.unlinkSync(outPath)` (best-effort) in `fail()`, as `checkDone` already does.
- **Breaking for 2.0.0:** No.

### M-19. Destructive staff actions are not owner-gated — any staff member can purge all error logs or replace-restore a server backup in any guild
- **Severity:** Medium (destructive, global scope, no per-guild check)
- **File:** `src/dashboard.js:2715-2725` (`POST /api/staff/errors/purge`, `requireStaffWrite` — `ids` omitted purges **all** rows + clears `logs/bot-errors.log`); `:1870-1905` (`POST /api/staff/serverbackups/:backupId/restore`, `requireStaffWrite`, `replace` flag deletes roles/channels not in the backup); `src/utils/errorLogger.js:181+` (`purgeErrorLogs`)
- **What is wrong:** `requireStaffWrite` admits any Discord staff user and any local admin/staff account. Those accounts can therefore (a) wipe the entire error-log history (audit row is written, but the evidence is gone), and (b) restore a server backup with `replace=true` into **any** guild the bot is in — the route looks the backup up by id only, with no `requireGuildAccess`/Manage-Guild check for that guild — deleting roles and channels that are not in the backup. Client-side `confirm()` dialogs are the only guard. Owner-only routes (`/broadcast`, `/staff/manage`) show the codebase already has the right gate for destructive global actions.
- **Suggested fix:** Require `requireOwner` (or `requireAdmin`) for purge-all and for replace-mode restores; keep plain restore behind `requireStaffWrite` but add a per-guild access check.
- **Breaking for 2.0.0:** Behaviour change for non-owner staff — acceptable in a major.

### M-20. Legacy general log channel mirrors only to `moderation`, never to `master` — changing it no longer moves all log types
- **Severity:** Medium (wrong behaviour after the 1.16.20 migration; contradicts the code comment)
- **File:** `src/utils/guildSettings.js:345-350`; `src/utils/logChannels.js:14-22` (seed sets *both* `master` and `moderation` from `guild_settings.log_channel_id`)
- **What is wrong:** The seed (`ensureSeeded`) treats the legacy general log channel as the source for both `master_channel_id` and `moderation_channel_id`, and the comment at `guildSettings.js:345` says "The general log channel is the master log channel's legacy source." But `setGuildSettings` only calls `mirrorLogChannel(guildId, 'moderation', …)` — the master is never updated by a legacy save. After the seed runs once, changing the General tab's log channel moves only moderation logs; every other type keeps following the stale master. The General tab picker itself renders from `logChannelsEffective?.moderation` (`settings.ejs:36`), so the UI presents it as the moderation channel while the label/history implies the general log channel.
- **Suggested fix:** Decide one semantics and implement it: either mirror the general channel to `master` as well (matching the seed/comment), or relabel the General tab picker as the moderation log channel. Also make the log-channels POST treat an empty per-type value as "use master" consistently (currently an empty string is ignored and the old value kept, while an empty master clears it).
- **Breaking for 2.0.0:** Minor behaviour change either way; document the chosen semantics.

### M-21. Bulk deletes are invisible in the modlog — /purge and /clear leave no message record
- **Severity:** Medium
- **File:** `src/events/messageLog.js:53-101` (listens only to `MessageDelete` / `MessageUpdate`); no `MessageBulkDelete` listener anywhere in `src/` (grep confirms)
- **What is wrong:** Discord emits `MessageBulkDelete` (not individual `MessageDelete`) for `bulkDelete`. Neither `/purge` (`src/commands/moderation/purge.js`, which writes only a count/filter row to `purge_logs`) nor `/clear` (`src/commands/moderation/clear.js`, which writes nothing) produces any modlog entry, so a bulk deletion of up to 100 messages leaves no content record — the evidence a modlog exists to preserve.
- **Suggested fix:** Add a `MessageBulkDelete` handler that logs channel, count, and message IDs (content is unavailable for uncached messages, so record that honestly) to the modlog channel + `message_logs`.
- **Breaking for 2.0.0:** No.

### M-22. Automod's non-spam rules have no cooldown — every offending message adds another warn / re-applies the timeout
- **Severity:** Medium
- **File:** `src/utils/automod.js:278-324` (`handleMessage`: caps / banned-word / invite / link branches call `applyAction` with no reset); contrast spam at `:277-280` and duplicates at `:290-293`, which clear their windows ("reset so one burst = one action")
- **What is wrong:** Spam and duplicate floods action once per burst, but a banned word, invite, link, or caps message actions on *every* message. A user pasting 20 messages with a banned word gets 20 warns in `warns.json` (and 20 `automod_actions` rows); with a `delete_timeout` action each message also re-extends the timeout. Warn counts inflate fast and the "warnings" list becomes noise.
- **Suggested fix:** Give the content rules the same treatment as spam: a short per-user action cooldown (e.g. one action per user per 60 s per rule) or clear/skip while an identical action is already in effect.
- **Breaking for 2.0.0:** No.

### M-23. /snipe and /editsnipe repost deleted content unredacted, in a public (non-ephemeral) reply
- **Severity:** Medium
- **File:** `src/commands/moderation/snipe.js:16-19`; `src/commands/moderation/editsnipe.js:16-18`
- **What is wrong:** Both commands embed `sniped.content` / `sniped.before` / `sniped.after` verbatim with no redaction and no `MessageFlags.Ephemeral`. The modlog deliberately redacts tokens/passwords (`src/events/messageLog.js:8-15`, `SECRET_PATTERN` / `DISCORD_TOKEN`), and ghost-ping does the same (`src/events/ghostPing.js:9-15`) — but snipe bypasses both, so a deleted message containing a token, password, or API key is displayed in-channel to everyone who can see it, exactly when the author tried to delete it.
- **Suggested fix:** Reuse the `redact()` helper from `messageLog.js`/`ghostPing.js` in both commands and reply ephemerally.
- **Breaking for 2.0.0:** No.

### M-24. Modmail relay leaks staff-side chatter to the user — any message in a thread is forwarded verbatim
- **Severity:** Medium
- **File:** `src/utils/modmail.js:88-100` (`relayThreadToDm`); `src/events/modmailRelay.js:8-11`
- **What is wrong:** `relayThreadToDm` forwards *every* non-bot message in an open modmail thread to the user's DM, with no check that the sender is staff/support, and no distinction between a reply and an internal note. Staff discussing the user in the thread (assessment, internal context, another ticket's details) is sent straight to that user. The thread channel is staff-visible by overwrite, but the relay assumes everything typed there is a reply.
- **Suggested fix:** Relay only messages from members holding the support role (or an explicit `!reply` prefix / reply-to-bot convention), and/or add a staff-only internal-note affordance that never relays.
- **Breaking for 2.0.0:** No (behaviour fix; a reply-prefix convention would be a small UX change).

### M-25. Attachment-only modmail messages are silently dropped in both directions
- **Severity:** Medium
- **File:** `src/events/modmailDm.js:7`; `src/events/modmailRelay.js:7`
- **What is wrong:** Both handlers return early on `if (!message.content.trim()) return;`, so a DM or staff reply consisting only of an image/file never reaches the other side — no thread is opened, no error is shown. The relay code itself anticipates this case (`modmail.js:78,98`: `message.content.slice(0, 4000) || '(attachment only)'`), but that fallback is unreachable because of the early return.
- **Suggested fix:** Treat messages with attachments as content (`message.attachments.size > 0` passes the gate) and forward the attachment URLs.
- **Breaking for 2.0.0:** No.

### M-26. Warn-threshold auto-action re-fires on every warn past the threshold
- **Severity:** Medium
- **File:** `src/commands/moderation/warn.js:30`
- **What is wrong:** `if (settings.warnThreshold && warns.length >= settings.warnThreshold ...)` — with threshold 3, the 4th, 5th, … warn each re-applies the timeout/kick/ban. A user already kicked for hitting the threshold gets kicked again on the next warn (if they rejoined), and a banned user gets re-banned; there is no "already actioned at this count" state. Separately, `/warn add` has no self-check, bot-check, or hierarchy check (unlike ban/kick/tempban), so a mod can warn the server owner or themselves and inflate counts toward the threshold.
- **Suggested fix:** Fire only when `warns.length === settings.warnThreshold` (or record the count at which the action last fired), and add the tempban-style hierarchy + self checks to `/warn add`.
- **Breaking for 2.0.0:** No.

### M-27. Two simultaneous `/play`s can both fail the voice join (concurrent `createQueue` race)
- **Severity:** Medium
- **File:** `src/utils/musicQueue.js:139-205` (`createQueue`), `src/utils/musicQueue.js:327-360` (`addTrack`)
- **What is wrong:** `createQueue` does `queues.set(guildId, queue)` synchronously (line 174) *before* awaiting `entersState(connection, Ready, 10_000)` (line 201). A second `/play` arriving during that 10 s window sees a queue, pushes its track, and calls `playNext`, which finds the connection not `Ready`, throws `VOICE_NOT_READY`, and calls `destroyQueue` — destroying the connection the first join was still establishing. The first `createQueue`'s `entersState` then rejects on the destroyed connection and also reports join failure. Both users get "Could not join the voice channel" even though the join would have succeeded. Same shape via `/join` racing `/play`.
- **Suggested fix:** Track an in-flight join promise per guild (`joining.get(guildId)`); concurrent `addTrack`/`joinVoice` calls await the same promise instead of creating/using a half-ready queue.
- **Breaking for 2.0.0:** No (internal concurrency fix).

### M-28. 24/7 mode — `ensure247` never awaits the join, so it reports success when the join fails
- **Severity:** Medium
- **File:** `src/utils/music247.js:17-35` (`ensure247`), `src/commands/music/247.js:44-47`
- **What is wrong:** `ensure247` calls `createQueue(guildId, channel, null)` without `await` inside a `try/catch` that can therefore only catch synchronous throws; the async rejection (e.g. the 10 s join timeout in `musicQueue.js:201-212`) becomes an unhandled rejection and `ensure247` returns `true`. `/247 enable` then replies success with no warning (`247.js` branches on the `joined` return value, which is always `true` on this path). A second, related gap: the 60 s checker (`music247.js:51-60`) uses `getVoiceConnection(guildId)` as its "already connected" test, and `createQueue`'s join is fire-and-forget, so a join stuck in `Connecting`/`Signalling` can be re-entered by the checker or by `handleBotVoiceLeave`'s 3 s rejoin while a previous attempt is still pending — two `createQueue` calls for one guild, the second overwriting `queues` and orphaning the first player/listener set.
- **Suggested fix:** `await createQueue(...)` and return `created.ok`; add a per-guild in-flight-join guard shared by `ensure247`, `handleBotVoiceLeave`, and the checker.
- **Breaking for 2.0.0:** No.

### M-29. Counting game race — two correct numbers at once both count
- **Severity:** Medium
- **File:** `src/utils/counting.js:55-84` (`handleCountingMessage`)
- **What is wrong:** Read-then-write with no atomicity: the handler reads `current_count` from `counting_settings`, validates the message against `expected = current + 1`, then does an unconditional `UPDATE ... SET current_count = ?`. Two messages with the same correct number arriving together both validate against the same `expected`, both update to the same count, both get ✅ and both increment `counting_counts` (`src/events/counting.js`). The count advances by 1 but two messages were accepted for it (and the "same user twice in a row" rule can also be bypassed this way).
- **Suggested fix:** Conditional update — `UPDATE counting_settings SET current_count = ?, last_counter_id = ? ... WHERE guild_id = ? AND current_count = ?` (expected − 1) — and only react/count when `affectedRows === 1`; otherwise treat the message as ruined/ignored. Same treatment for the ruin path.
- **Breaking for 2.0.0:** No.

### M-30. Leveling XP is read-then-write — concurrent messages lose XP and can beat the 60 s cooldown
- **Severity:** Medium
- **File:** `src/utils/leveling.js:104-141` (`awardXp`), `src/utils/leveling.js:215-242` (`awardVoiceXp`)
- **What is wrong:** Both functions `SELECT xp, level, last_xp_at`, compute `newXp = oldXp + gained` in JS, then `INSERT ... ON DUPLICATE KEY UPDATE xp = VALUES(xp)`. Two messages in quick succession both read the same `oldXp` and the second write overwrites the first — one message's XP is silently lost. The cooldown has the same flaw: both reads see the same old `last_xp_at`, both pass the `< cooldown` check, both award. (`messages` counting is safe — it uses an atomic `messages = messages + 1`.)
- **Suggested fix:** One atomic statement, e.g. `INSERT ... ON DUPLICATE KEY UPDATE xp = LEAST(xp + VALUES(xp), <maxLevelXp>), level = ..., last_xp_at = CURRENT_TIMESTAMP` with the cooldown enforced via a `WHERE last_xp_at < NOW() - INTERVAL 60 SECOND` style guard, or a transaction with `SELECT ... FOR UPDATE`.
- **Breaking for 2.0.0:** No.

### M-31. TempVC creates orphan voice channels that are never deleted
- **Severity:** Medium
- **File:** `src/utils/tempvc.js:92-100` (leave path), `src/utils/tempvc.js:124-142` (create path)
- **What is wrong:** Two holes. (a) The leave path only looks in cache: `guild.channels.cache.get(leftId)` — if the temp channel is not cached, the empty channel is never deleted even though the DB row is still there. (b) The create path creates the Discord channel, *then* inserts the `temp_channels` row, *then* `member.voice.setChannel(channel).catch(() => {})`. If the move fails (member left the hub in the meantime, missing Move Members permission) the channel is created and tracked but empty — and since nobody is in it, no leave event will ever fire for it, so the delete path never runs. Same if the DB insert fails (swallowed by `db.query`). Orphan channels accumulate until an admin deletes them.
- **Suggested fix:** `fetch` the channel on the leave path when the cache misses; on the create path, if the move fails (or the row insert fails), delete the just-created channel; add a periodic sweep for empty tracked temp channels as a backstop.
- **Breaking for 2.0.0:** No.

### M-32. Vanity-URL invite attribution can never fire (cache is refreshed before it is compared)
- **Severity:** Medium
- **File:** `src/utils/inviteTracker.js:99-118` (`recordJoin`), `:45` (`refreshGuildInvites`)
- **What is wrong:** `recordJoin` calls `refreshGuildInvites(guild)` first, and `refreshGuildInvites` unconditionally sets `vanityCache` to the *current* vanity uses (`:45`). The vanity check then does a fresh `fetchVanityData()` and compares `(vanityCache.get(guild.id) ?? 0) < vanityData.uses` — the two values were just read seconds apart from the same source, so the comparison is (barring a join in that exact instant) always false. Vanity joins are therefore always recorded as `invite_code = 'unknown'`, never `'vanity'`.
- **Suggested fix:** Snapshot the cached vanity count *before* calling `refreshGuildInvites`, and compare the fresh value against the snapshot.
- **Breaking for 2.0.0:** No.

### M-33. Confession approve/deny race — double-approve posts twice; approved-but-unposted is a dead end
- **Severity:** Medium
- **File:** `src/events/confessionInteraction.js:32-48`
- **What is wrong:** The handler reads the confession, checks `status !== 'pending'` in memory, then runs an unconditional `UPDATE confessions SET status = 'approved' ...`, then `postConfession`. Two staff members clicking Approve at once both pass the pending check and both post — the confession appears twice. Worse, if the `UPDATE` succeeds but `postConfession` fails (channel deleted / no permission), the row is now `'approved'` and never posted, and any retry click hits the `status !== 'pending'` branch ("Already reviewed") — there is no path that ever posts it.
- **Suggested fix:** Claim with `UPDATE ... SET status='approved' WHERE id=? AND status='pending'` and proceed only if `affectedRows === 1`; on post failure, roll the status back to `'pending'` (or surface a retry).
- **Breaking for 2.0.0:** No.

### M-34. Re-engagement logs failed deliveries as sent — those members are never retried for 30 days
- **Severity:** Medium
- **File:** `src/utils/reengage.js:60-88` (`runReengageJob`)
- **What is wrong:** The `INSERT INTO reengage_logs ...` runs unconditionally for every inactive member, whether the DM/channel post succeeded or failed (`member.send(...).then(() => true).catch(() => false)` only feeds the `sent`/`skipped` counters). `findInactiveMembers` then suppresses anyone messaged in the last 30 days. A member whose DM was closed (or whose channel post failed — `channel.send(...).catch(() => {})` still counts as `sent += 1`) is marked as contacted and will not be retried for a month despite never receiving anything.
- **Suggested fix:** Only write the `reengage_logs` row when delivery actually succeeded.
- **Breaking for 2.0.0:** No.

### M-35. Status-role 10-minute sweep strips roles from offline members (absent presence ≠ cleared status)
- **Severity:** Medium
- **File:** `src/utils/statusRoles.js:26-48` (`customStatusText`, `applyStatusRoles`), `:55-60` (`sweepStatusRoles`)
- **What is wrong:** `customStatusText` returns `''` when `member.presence` is absent, and `applyStatusRoles` then treats the role as "should not have" and removes it. The sweep fetches *all* members (`guild.members.fetch()`) and applies this to each — but offline members have no presence object, even though their custom status may still be set. Every 10 minutes the sweep can strip status roles from offline members; they are only re-granted when the member comes online and a `PresenceUpdate` fires. The event-driven path is correct; the sweep is not.
- **Suggested fix:** In the sweep, skip members with no `presence` (unknown state) instead of treating them as "no status"; only remove on a positive "presence exists and status does not match" signal.
- **Breaking for 2.0.0:** No.

### M-36. `/playlist load` bypasses DJ mode entirely
- **Severity:** Medium
- **File:** `src/commands/music/playlist.js` (whole file — no `requireDJ` import/call), `src/utils/djCheck.js:14-22`
- **What is wrong:** Every other music command goes through `requireDJ` (`play`, `skip`, `stop`, `pause`, `resume`, `filter`, `queue-clear`, `join`, `lyrics`), and with `djOnlySkip` off the design is "every music command requires the DJ role". `/playlist load` never calls it — any member can queue up to 50 tracks (and start playback) in a DJ-gated server. (`/playlist save/list/delete/rename` are harmless without the check; `load` is the bypass.)
- **Suggested fix:** `requireDJ(interaction, 'playlist')` (or `'play'`) at the top of the `load` branch.
- **Breaking for 2.0.0:** No (permission fix; DJ-mode servers get the gating they configured).

### M-37. Giveaway reroll can pick the same winner again (previous winners are never recorded)
- **Severity:** Medium
- **File:** `src/utils/giveaways.js:111-129` (`endGiveaway`)
- **What is wrong:** There is no winners table and `endGiveaway({ reroll: true })` draws from the same `getEntryWeights` pool as the original draw. A reroll — whose entire purpose is "pick *different* winners" — can return the same user(s). The announcement even says "re-rolled" while naming the same person.
- **Suggested fix:** Persist winners on end (new `giveaway_winners` table or a column) and exclude previous winners from the reroll pool (falling back to the full pool only if everyone has already won).
- **Breaking for 2.0.0:** No (additive table; old ended giveaways have no recorded winners, so their first reroll under the new code would behave as today — acceptable).

### M-38. Stream checker — no fetch timeout, no batching, no overlap guard: hung checks stall all streamers and can double-announce
- **Severity:** Medium
- **File:** `src/utils/streamNotifier.js:56-103` (`checkTwitch`/`checkYouTube`/`checkKick` — no `AbortSignal`), `:236-270` (`checkAllStreams`), `:271-276` (`startStreamChecker`)
- **What is wrong:** The three platform checkers `fetch()` with no timeout (contrast `fetchLatestClip` in the same file, which uses `AbortSignal.timeout(10_000)`), and `checkAllStreams` awaits them sequentially per streamer. One hung Helix/YouTube/Kick request stalls every streamer behind it for the whole poll. `startStreamChecker`'s `setInterval` has no in-flight guard, so a slow poll overlapping the next one runs `checkAllStreams` twice concurrently — both runs can see `wasLive = false`, both announce, and only then does the trailing `UPDATE streamers SET is_live` land. Separately, Twitch is checked one request per streamer although Helix accepts up to 100 `user_login` values per request — at scale this is a needless rate-limit risk (currently 2 servers, so this sub-point is minor). Also `/stream-check` (`src/commands/streams/stream-check.js`) has its own slice of the same race: it reads `wasLive`, then `checkOneStreamer` flips `is_live` in the DB, then the command announces — a poller tick that read the row in between announces the same go-live a second time.
- **Suggested fix:** Add `AbortSignal.timeout(10_000)` to the three checkers; guard the interval with an in-flight flag; batch Twitch logins per Helix request; make the poller claim the transition atomically (`UPDATE ... WHERE is_live = 0`) before announcing.
- **Breaking for 2.0.0:** No.

---

## Low

### L-01. `db.initDatabase()` is fire-and-forget — self-heal migrations race the first commands
- **Severity:** Low
- **File:** `index.js:47-49`
- **What is wrong:** `db.initDatabase()` is called without `await` and its promise is not handled; `client.login()` proceeds immediately. The `MISSING_COLUMNS` migrations run after the MySQL ping inside that async function, so there is a window at startup where commands can run against tables that have not yet gained their columns — those queries fail, return `null`, and the feature silently degrades until the migration lands seconds later. `initDatabase()` itself catches its own errors, so the un-awaited promise cannot reject unhandled; the issue is purely the ordering race.
- **Suggested fix:** `await db.initDatabase()` (or `db.initDatabase().catch(...)`) before `client.login()`.
- **Breaking for 2.0.0:** No.

### L-02. Bulk-deploy diagnostics blame the wrong command — the error path prints element `[0]` as the culprit
- **Severity:** Low
- **File:** `src/deploy-commands.js:94-100`
- **What is wrong:** On a bulk-PUT failure the script prints `commands[0]` as "Rejected element [0]", implying the first command is the culprit. Discord bulk errors carry the failing element's index in `err.rawError.errors`; the failing element is at that index, not necessarily index 0. (The raw error *is* also printed, so the information is present — the `[0]` line is actively misleading, not missing.) The single-mode path already names the real failing command correctly.
- **Suggested fix:** Parse the failing index out of `err.rawError.errors` (keys are the array indices) and print that element; fall back to `[0]` only when no index is reported.
- **Breaking for 2.0.0:** No. (Side note: the default `DEPLOY_LIMIT=100` currently covers the ~40 top-level commands; if the count ever exceeds 100, bulk deploy would silently drop — and wipe from Discord — commands past the limit. The script does print a warning when that happens.)

### L-03. No dedicated login brute-force limiter and no CSP
- **Severity:** Low
- **File:** `src/dashboard.js:65` (global limiter), `:66` (helmet)
- **What is wrong:** The only rate limiter in the whole dashboard file (verified by grep — no other `rateLimit` usage exists) is the global `rateLimit({ windowMs: 15 * 60_000, limit: 300 })`, which applies per-IP to every route including static assets. There is no stricter limiter on the login routes, so credential-stuffing against local-account login is throttled only by the same generous budget as ordinary browsing. (Keying is covered separately in M-17.) Separately, `helmet({ contentSecurityPolicy: false })` disables CSP entirely — no Content-Security-Policy header is sent. Impact is limited (EJS escapes interpolated values by default, and the dashboard is not public by default), so this is defence-in-depth, not an open hole.
- **Suggested fix:** Add a tight per-route limiter on login/setup endpoints (e.g. 10 attempts / 15 min per IP, plus a lockout/backoff), and re-enable CSP with a policy that allows the dashboard's own inline scripts/styles or moves them out of line.
- **Breaking for 2.0.0:** No.

### L-04. Transcript subtitle always shows "Opened by: —"
- **Severity:** Low
- **File:** `src/utils/transcript.js:65`
- **What is wrong:** the template uses `ticket?.userId`, but the ticket row field is `user_id` (see `src/utils/tickets.js:281`, which correctly uses `ticket.user_id`). The subtitle therefore always renders "Opened by: —".
- **Suggested fix:** `ticket?.user_id`.
- **Breaking for 2.0.0:** No.

### L-05. No per-user open-ticket limit — one user can open unlimited ticket channels
- **Severity:** Low
- **File:** `src/events/ticketInteraction.js:74-100` (create modal), `src/utils/tickets.js:createTicketChannel` / `createTicketRecord`
- **What is wrong:** the create path never checks whether the user already has an open ticket (or how many). Nothing caps tickets per user or per guild. A user (or a misbehaving script) can spam the Create button and fill the server with ticket channels.
- **Suggested fix:** Check for an existing `status IN ('open','claimed')` ticket for the user and either refuse or point at it; consider a per-guild cap.
- **Breaking for 2.0.0:** Behaviour change, but a spam guard — flag it in the changelog, not breaking in the API sense.

### L-06. In-memory timers die on restart — poll auto-end, ticket deletion, trade expiry
- **Severity:** Low
- **File:** `src/commands/utility/poll.js:55-61`, `src/utils/tickets.js:287-292`, `src/commands/economy/trade.js:87-95`, `src/utils/heist.js:61`
- **What is wrong:** the poll auto-end timer, the ticket 60-second deletion timer, the trade 61-second expiry timer and the heist 60-second finish timer are all plain `setTimeout`s held only in memory (some `.unref()`d). A restart loses them: a timed poll never auto-ends, a closed ticket channel is never deleted, a trade stays `pending` past its 60 s (nothing else enforces `expires_at`), a forming heist is never resolved (see also H-07).
- **Suggested fix:** On startup, sweep the DB for due work (polls with `ends_at` passed and not ended, tickets `closed` with no deletion, trades `pending`/`accepted` past `expires_at`, heists `forming` past their window) and resolve them.
- **Breaking for 2.0.0:** No.

### L-07. Blackjack hit vs auto-stand race can pay the win twice
- **Severity:** Low
- **File:** `src/events/blackjackInteraction.js:32-73`, `src/commands/casino/blackjack.js:70-94`
- **What is wrong:** the 2-minute auto-stand timer and a Hit/Stand click can settle the same hand concurrently. The interaction path credits the payout (`casino.payout`) *before* calling `settle()`, which is what sets `game.over = true` and deletes the game; the timer checks `stillThere.over` only at its start. If the timer fires between the payout and `settle()`, both paths credit `bet * 2`.
- **Suggested fix:** Set `game.over = true` (and delete from the map) *before* any payout, or guard settlement with a single compare-and-set.
- **Breaking for 2.0.0:** No.

### L-08. Ticket Claim button lets the ticket creator claim their own ticket; `/ticket-claim` does not
- **Severity:** Low
- **File:** `src/events/ticketInteraction.js:47-55` vs `src/commands/tickets/ticket-claim.js`
- **What is wrong:** the button path gates on `canManageTicket`, which returns true for the ticket creator (`src/utils/tickets.js:163-167`), while the slash command gates on `isSupport` (staff/admin only). Same action, two different permission rules.
- **Suggested fix:** Use `isSupport` in the button path too.
- **Breaking for 2.0.0:** No.

### L-09. Restore matches roles/channels by name only — duplicate names collide
- **Severity:** Low
- **File:** `src/utils/serverBackup.js:71-75,95-100` (`roleByName`/`channelByName` maps keyed by name)
- **What is wrong:** Discord allows duplicate role names and duplicate channel names within a guild. The maps keep only the last entry per name, so a restore updates the wrong role/channel and silently skips the other(s); in replace mode the survivors can then be deleted as "not in the backup". Unlikely in practice (most servers have unique names), but the data model cannot represent the case.
- **Suggested fix:** Match by id first, fall back to name; store ids in the snapshot (see M-12).
- **Breaking for 2.0.0:** No.

### L-10. Log-channels POST ignores an empty per-type value instead of clearing it
- **Severity:** Low
- **File:** `src/dashboard.js: ~2380-2395` (`POST /api/guilds/:id/log-channels`: `else if (typeof v === 'string' && v !== '' && channelIds.has(v)) patch[t.key] = v;` — no branch for `''`)
- **What is wrong:** Sending `''` for a type is silently ignored (old value kept), while `''` for the master clears it (`patch.master = body.masterChannelId || ''`). The JS client always sends `'master'`/`'off'`/an id, so this only bites direct API/form callers — but it is the same silent-drop class as M-13, in the newest endpoint.
- **Suggested fix:** Treat `''` for a type as "use master" (`null`) explicitly, or return 400.
- **Breaking for 2.0.0:** No.

### L-11. Staff anti-nuke settings API accepts unvalidated channel/role ids
- **Severity:** Low
- **File:** `src/dashboard.js:3048-3062` (`POST /api/staff/antinuke/settings` — `logChannelId` and `whitelistRoles` stored verbatim); contrast the per-guild settings route (`: ~1050-1075`), which validates ids against the guild's real channels/roles
- **What is wrong:** Any string is accepted for `logChannelId` and any array for `whitelistRoles` (including ids from other guilds or nonexistent roles). The values can never match anything, so the worst case is a silently non-functional whitelist/log channel — but the plain-POST fallback (`:3065-3080`) has the same gap, and the inconsistency with the validated per-guild route is a trap for future callers.
- **Suggested fix:** Validate against the guild's channel/role lists, as the per-guild route does.
- **Breaking for 2.0.0:** No.

### L-12. `GET /logout` destroys the session — logout CSRF
- **Severity:** Low
- **File:** `src/dashboard.js:527` (`app.get('/logout', … req.session.destroy(…))`)
- **What is wrong:** A state-changing action on a GET means any page the user visits (or image URL) pointing at `/logout` logs them out. Annoyance-level, but trivially fixable and the same "GET must not mutate" rule the rest of the dashboard follows.
- **Suggested fix:** Make it a POST (or require a token).
- **Breaking for 2.0.0:** No (header link updated in the same change).

### L-13. Error-log `shard` filter with a non-numeric value silently returns an empty list
- **Severity:** Low
- **File:** `src/dashboard.js:2700-2710` (`GET /staff/errors`: `where.push('shard_id = ?'); params.push(parseInt(shard, 10))` — `parseInt('abc')` is `NaN`, passed to mysql2)
- **What is wrong:** `?shard=abc` yields zero rows instead of a 400 or "all shards". The `level` filter is allow-listed; the `shard` filter is not validated the same way. Cosmetic, but it is a filter that lies.
- **Suggested fix:** Ignore the filter (or 400) when `parseInt` is `NaN`.
- **Breaking for 2.0.0:** No.

### L-14. `serverStatsEnabled` coerces the string `"false"` to `true`
- **Severity:** Low (direct-API callers only)
- **File:** `src/dashboard.js:989` (`patch.serverStatsEnabled = Boolean(body.serverStatsEnabled)`)
- **What is wrong:** `Boolean("false")` is `true`. Every other boolean in the same handler compares `=== true || === 'true'`. A raw JSON caller sending `{"serverStatsEnabled": "false"}` (or a form posting that string) enables server stats instead of disabling them. The dashboard's own `formToJSON` sends real booleans, so the UI path is unaffected.
- **Suggested fix:** Use the same `=== true || === 'true'` test as the neighbouring fields.
- **Breaking for 2.0.0:** No.

### L-15. /timeout has no self-check (ban/kick/tempban all have one)
- **Severity:** Low
- **File:** `src/commands/moderation/timeout.js:13-20`
- **What is wrong:** no `user.id === interaction.user.id` guard. A moderator with `ModerateMembers` can timeout themselves (the bot can do it — `moderatable` only tests the bot's position). Ban (`ban.js:18`), kick (`kick.js:17`) and tempban (`tempban.js:30-31`) all refuse self-action.
- **Suggested fix:** Add the same self-check.
- **Breaking for 2.0.0:** No.

### L-16. Verification challenges are keyed by user only — cross-guild collision; captcha submit bypasses the enabled check
- **Severity:** Low
- **File:** `src/utils/verification.js:14` (`pendingChallenges` keyed by `interaction.user.id`); `src/utils/verification.js:75-92` (`answerCaptcha`); `src/events/verificationInteraction.js:13-15`
- **What is wrong:** a user who clicks Verify in two guilds overwrites their own pending challenge — the first guild's answer then fails with "Challenge expired" (`answerCaptcha` deletes the entry on guild mismatch). Separately, the button path checks `settings.verificationEnabled`, but the modal-submit path (`answerCaptcha`) never does, so a challenge issued before an admin disables verification still grants the role.
- **Suggested fix:** Key `pendingChallenges` by `${guildId}:${userId}`; check `verificationEnabled` in `answerCaptcha`.
- **Breaking for 2.0.0:** No.

### L-17. Tempban expiry — a missing guild is retried (and warned) forever; duplicate active tempbans are possible
- **Severity:** Low
- **File:** `src/utils/tempban.js:88-96` (`processExpiredTempbans`: `continue` without `markUnbanned` when `client.guilds.fetch` fails); `sql/schema.sql:1097-1109` (`temp_bans` has no unique key on active `(guild_id, user_id)`)
- **What is wrong:** if the bot was kicked from a guild (or the fetch fails transiently), the expired row is never marked done, so every 5-minute tick logs "Tempban expiry skipped: guild not found" forever. And two concurrent `/tempban` calls for the same user can both pass the `getActiveTempban` check (`src/commands/moderation/tempban.js:51-55`) and insert duplicate active rows (benign at expiry because of the still-banned guard, but `/tempban-list` then shows duplicates).
- **Suggested fix:** Mark the row done (or delete it) when the guild is permanently gone; add a partial unique constraint / check-then-insert guard for active tempbans.
- **Breaking for 2.0.0:** No (schema addition is additive).

### L-18. /clear deletes pinned messages and writes no audit record (unlike /purge)
- **Severity:** Low
- **File:** `src/commands/moderation/clear.js:13-16`
- **What is wrong:** `bulkDelete(amount, true)` with no filter deletes pinned messages and the bot's own messages, and nothing is logged anywhere. `/purge` (`src/commands/moderation/purge.js:28-30,56-62`) explicitly skips pinned/old messages and writes a `purge_logs` row — `/clear` is the same destructive operation without either safeguard.
- **Suggested fix:** Route `/clear` through the same `filterMessages` helper (or at least exclude pinned) and write a `purge_logs` row.
- **Breaking for 2.0.0:** No.

### L-19. Modmail open-thread race can create two threads for one user
- **Severity:** Low
- **File:** `src/utils/modmail.js:56-60` (`relayDmToThread`: `getOpenThread` → `openThread`, non-atomic)
- **What is wrong:** two DMs arriving near-simultaneously both see no open thread and both create a channel + DB row (no unique constraint on open `(guild_id, user_id, status)` in `sql/schema.sql:827-838`). Staff then reply in one thread while the user's later messages land in the other.
- **Suggested fix:** Serialise per user (in-memory lock) or add a unique partial index and handle the duplicate-key case by re-reading.
- **Breaking for 2.0.0:** No.

### L-20. /error silently drops the context it is supposed to show
- **Severity:** Low (folded here from the JSON cluster's site list for completeness — same root cause as H-01)
- **File:** `src/commands/staff/error.js:15` (`context = r.context ? JSON.stringify(JSON.parse(r.context), null, 2) : '';` inside `try {} catch {}`)
- **What is wrong:** `error_logs.context` is a `JSON` column (`sql/schema.sql:433`), and mysql2 returns it already parsed as an object — `JSON.parse(object)` throws, the empty `catch {}` swallows it, and the Context section is silently omitted. The correct handling already exists as `src/utils/formatErrorContext.js` (and the dashboard uses it, `src/dashboard.js:2719`); `/error` just doesn't use it.
- **Suggested fix:** Use `formatErrorContext(r.context)` in `error.js`. Fixed by the same shared helper as H-01.
- **Breaking for 2.0.0:** No.

### L-21. Automod does 2–3 uncached DB queries per message; slowmode schedules use host-local time
- **Severity:** Low
- **File:** `src/utils/automod.js:250-254` (`getGuildSettings` — cached 60 s, fine — plus an uncached `getSettings` DB query per message, and a second `getSettings` call in the new-member link path at `:258`; `contentFilter.getRules` at `:306` is another per-message query); `src/utils/slowmode.js:37` (`now.getHours()`)
- **What is wrong:** `getSettings` has no cache (unlike `getGuildSettings`, `src/utils/guildSettings.js:138-141`, 60 s TTL), so every message in a guild costs at least one `automod_settings` query plus one `content_filter_rules` query, against a 10-connection pool (`src/utils/database.js`, `connectionLimit: 10`). Separately, the slowmode day/night schedule keys off the host's local hour, not any guild timezone, so "night" follows the server clock.
- **Suggested fix:** Cache automod settings + filter rules with the same 60 s TTL/invalidation pattern as guild settings; document the slowmode timezone (or store a per-guild TZ).
- **Breaking for 2.0.0:** No.

### L-22. `/setlevel` accepts negative levels/XP and then lies about success
- **Severity:** Low
- **File:** `src/commands/leveling/setlevel.js:12-35`; `src/utils/leveling.js:9-11` (`xpForLevel`)
- **What is wrong:** The `level`/`xp` integer options have no `setMinValue(0)`. A negative level makes `xpForLevel` return `NaN` (`100 * Math.pow(-5, 1.5)`), the `INSERT` fails (or stores garbage), `db.query()` swallows it, and the command still replies "is now level **0** with **NaN** XP." A negative XP similarly fails the unsigned-column write while reporting success. Admin-only, but a false success on a destructive admin action is exactly the wrong failure mode.
- **Suggested fix:** `setMinValue(0)` on both options and validate `Number.isFinite(xp)` before writing.
- **Breaking for 2.0.0:** No.

### L-23. Voice XP — zero-minute sessions are stored, and `/voicetime` XP disagrees with XP actually awarded
- **Severity:** Low
- **File:** `src/utils/voiceXp.js:27-44` (`finalizeSession`), `:83-91` (`getVoiceStats`)
- **What is wrong:** `finalizeSession` inserts a `voice_sessions` row even when `minutes === 0` (only the `awardVoiceXp` call is gated on `minutes > 0`), inflating the `sessions` count shown by `/voicetime`. Separately, `getVoiceStats` computes displayed XP as `totalMinutes * (config.leveling.voiceXpPerMinute ?? 2)`, ignoring the per-guild `settings.voiceXpPerMinute` that `awardVoiceXp` actually uses (`leveling.js:219`) as well as prestige multipliers and XP boosts — so the number shown is not the number earned.
- **Suggested fix:** Skip the insert when `minutes === 0`; compute displayed XP from the same per-guild rate (or store awarded XP on the session row).
- **Breaking for 2.0.0:** No.

### L-24. `/nowplaying` progress keeps advancing while paused
- **Severity:** Low
- **File:** `src/utils/musicQueue.js:240,400` (`playingStartedAt` set once, never adjusted by `pause`/`resume` at `:434-446`)
- **What is wrong:** `pause()`/`resume()` only call `player.pause()`/`unpause()`; `playingStartedAt` is never shifted, so `getNowPlaying`'s `elapsedSec` counts paused time and the progress bar drifts past the real position.
- **Suggested fix:** Record `pausedAt` on pause and shift `playingStartedAt` forward by the paused duration on resume.
- **Breaking for 2.0.0:** No.

### L-25. TempVC lock can lock the owner out; claim leaves the old owner's channel permissions behind
- **Severity:** Low
- **File:** `src/commands/tempvc/tempvc.js:46-52` (lock), `:74-90` (claim); `src/utils/tempvc.js:134-139`
- **What is wrong:** Lock sets `Connect: false` for `@everyone` but the owner's own overwrite only grants `ManageChannels`/`MoveMembers`, not `Connect` — if the owner leaves their locked channel they cannot rejoin it. Claim transfers the DB `owner_id` and grants the new owner manage rights but never removes the previous owner's explicit overwrite, so the old owner keeps managing the channel they no longer own.
- **Suggested fix:** Include `Connect: true` in the owner's overwrite (or exempt the owner in the lock); on claim, delete the old owner's overwrite.
- **Breaking for 2.0.0:** No.

### L-26. Giveaway embed promises a Nitro bonus that is never granted (operator-precedence bug in the bonus line)
- **Severity:** Low
- **File:** `src/utils/giveaways.js:24-28` (`giveawayEmbed`)
- **What is wrong:** `giveaway.bonus_role_id || giveaway.bonus_entries ? 'Nitro boosters get +1 bonus entry' : null` parses as `(bonus_role_id || bonus_entries) ? ...` — the Nitro line is shown whenever *any* bonus is configured, but `computeBonusEntries` (`giveaways.js:88-100`) only grants the Nitro +1 when the guild has a `boosterRoleId` configured. A giveaway with a bonus role in a server without a booster role advertises a bonus nobody receives.
- **Suggested fix:** Show the Nitro line only when the guild actually has a booster role configured (pass the setting in, or drop the line).
- **Breaking for 2.0.0:** No.

### L-27. Guild-only commands have no `setDMPermission(false)` — in DMs most fail with a generic error, and DJ mode can throw
- **Severity:** Low
- **File:** `src/utils/djCheck.js:14-22` (`canUseMusic` dereferences `member.permissions`); no `setDMPermission` anywhere in `src/commands/**` (verified by grep)
- **What is wrong:** Global slash commands are DM-usable by default. Only `/247` and `/stream-check` guard `interaction.guild`. In a DM, `interaction.member` is `null`; with DJ mode enabled `canUseMusic` throws `TypeError` on `member.permissions.has(...)` (caught by `interactionCreate` as a generic "Something went wrong"), and other guild-only commands fail the same opaque way instead of a clean "server only" reply. (Same class as M-01; this is the non-consolidated-command half.)
- **Suggested fix:** Add `.setDMPermission(false)` to guild-only command builders (and keep the `interaction.member` null-guard in `djCheck` as defence in depth).
- **Breaking for 2.0.0:** No (command re-registration via `deploy-commands` picks it up).

### L-28. `/restart` / `/shutdown` in unsharded mode exit the process with no process manager to bring it back
- **Severity:** Low
- **File:** `src/commands/owner/restart.js:17-27`, `src/commands/owner/shutdown.js:10-20`
- **What is wrong:** Unsharded, `restart` does `client.destroy(); process.exit(0)` and the code comment itself admits "Without one, the bot stays down until started again manually." The shipped production path is sharded/systemd, so this only bites a manual `start:unsharded` run — but the command gives no warning in that case, and a mistaken `/restart` there is a self-inflicted outage until someone SSHes in.
- **Suggested fix:** Refuse (or warn) when `!client.shard` and no process manager is detected, or always respawn via the shard manager path.
- **Breaking for 2.0.0:** No.

### L-29. Simultaneous joins can be attributed to the wrong inviter
- **Severity:** Low
- **File:** `src/utils/inviteTracker.js:101-110` (`recordJoin`)
- **What is wrong:** Attribution is "first invite whose `uses` increased" in a loop over the refreshed list. Two members joining at once (or one join plus an unrelated invite-use change) can both match the same first increased invite, misattributing the second join. There is no per-join disambiguation (Discord offers none in the API — this is a known limitation of use-count diffing — but the code does not even note it).
- **Suggested fix:** Accept as a known limitation (document it), or correlate with `GuildMemberAdd` timing more tightly; no clean code fix exists with this API.
- **Breaking for 2.0.0:** No.

### L-30. Invite rewards — coins are credited before the grant is recorded, and a failed credit still marks the reward granted
- **Severity:** Low
- **File:** `src/utils/inviteRewards.js:52-62` (`checkInviteRewards`)
- **What is wrong:** For coin rewards the code does `await addCoins(...).catch(() => {})` then unconditionally sets `ok = true` and inserts the `invite_reward_grants` row. If `addCoins` failed (DB down), the reward is marked granted but never paid, and never retried. (The role path is fine — a failed grant leaves `ok = false` and no row.) A concurrent double-run could also double-pay, since the grant row is written after the credit.
- **Suggested fix:** Only insert the grant row when the credit verifiably succeeded; ideally claim-then-pay (insert grant row first with `ON DUPLICATE KEY` + `affectedRows` check, pay only on a fresh claim).
- **Breaking for 2.0.0:** No.

### L-31. Application accept/deny race uses a stale in-memory status check
- **Severity:** Low
- **File:** `src/utils/applications.js:104-124` (`reviewApplication` checks `app.status`, passed in from the handler's earlier read)
- **What is wrong:** Two reviewers acting at once both read `status = 'pending'`, both pass the check, and both run: the `UPDATE` has no `WHERE status = 'pending'`, so accept and deny can both apply (last write wins the row) while the role is granted by the accept path and both DMs are sent.
- **Suggested fix:** `UPDATE applications SET status = ? ... WHERE id = ? AND status = 'pending'` and proceed only if `affectedRows === 1`.
- **Breaking for 2.0.0:** No.

### L-32. Welcome-card avatar fetch has no timeout — a hung CDN fetch stalls the whole welcome message
- **Severity:** Low
- **File:** `src/utils/welcomeCard.js:51-58` (`loadImage(avatarUrl)`), `src/utils/welcome.js:36-48`
- **What is wrong:** `loadImage` is awaited with no timeout/abort (contrast `lyrics.js`/`spotify.js`, which use `AbortSignal.timeout(10_000)`). A stalled avatar fetch delays `sendWelcome` indefinitely — the join message simply never arrives. (The canvas-unavailable and generation-failure fallbacks exist; the hang case is the gap.)
- **Suggested fix:** Race `loadImage` against a ~5 s timeout and fall back to initials, as the existing catch already does for failures.
- **Breaking for 2.0.0:** No.

### L-33. Stream-check cache can report a streamer offline for up to 4 minutes after they go live
- **Severity:** Low
- **File:** `src/utils/streamNotifier.js:22-31` (`CACHE_MS = 4 * 60_000`), `:56-103`
- **What is wrong:** The 4-minute result cache is shared by the 5-minute poller and the on-demand `checkOneStreamer` (`/stream-check`). A cached `{ live: false }` from just before a stream started makes a manual check report "Offline" even though the streamer is live, and the poller's own transition detection can be delayed by up to one cache lifetime.
- **Suggested fix:** Bypass the cache for on-demand checks, or shorten `CACHE_MS` to well under the poll interval.
- **Breaking for 2.0.0:** No.

### L-34. Level reminders have no unique key — double-clicking "Remind me" creates duplicate rows and duplicate DMs
- **Severity:** Low
- **File:** `src/events/levelRemindInteraction.js:18-27`; `sql/schema.sql:758-767` (`level_reminders` has only an index on `(guild_id, user_id)`, no unique key)
- **What is wrong:** The handler's check-then-insert (`SELECT ... reminded_at IS NULL`, then `INSERT`) races with itself on a double-click, and nothing in the schema stops duplicates. `handleLevelUp` then sends one DM per matching row and marks each reminded — the member gets the same DM twice.
- **Suggested fix:** Add `UNIQUE KEY (guild_id, user_id, target_level)` and `INSERT ... ON DUPLICATE KEY UPDATE` (or ignore).
- **Breaking for 2.0.0:** No (additive migration).

### L-35. Scheduled events mark reminders sent *before* sending them
- **Severity:** Low
- **File:** `src/utils/scheduledEvents.js:131-165` (`startEventChecker` tick)
- **What is wrong:** The tick sets `reminded = 1` (and `status = 'started'` for the start post) *before* doing the DM/channel work. If the process crashes mid-loop, the remaining RSVPs never get their 1-hour reminder and the event never gets its "starting now" post, with no retry — the flags say it already happened. (The giveaway code gets this ordering right by flipping status last; this is the mirror image.)
- **Suggested fix:** Set the flags after the sends succeed (or claim with the flag and reconcile on startup).
- **Breaking for 2.0.0:** No.

### L-36. Music idle-destroy timer can kill a brand-new idle queue
- **Severity:** Low
- **File:** `src/utils/musicQueue.js:225-240` (`playNext` empty-queue branch)
- **What is wrong:** Every time the queue empties, a 60 s `setTimeout` is scheduled with no handle stored and never cleared. The callback re-reads `queues.get(guildId)` at fire time — so if the old queue was destroyed and a *new* queue was created in the meantime (e.g. `/join` with nothing playing), the stale timer can destroy the new queue up to 60 s early. Multiple empty events also stack multiple timers (harmless individually, but untracked).
- **Suggested fix:** Store the timer handle on the queue object and `clearTimeout` it whenever the queue is destroyed or a track is added.
- **Breaking for 2.0.0:** No.

---

## Verified but fixed in 1.17.0 — excluded from the 2.0.0 counts

### Poll votes never saved (Vikings Hall #the-mead-hall, message 1575748714310668290) — VERIFIED, fix built as 1.17.0 (commit `846dcb3`)
- **Severity if it were counted:** High
- **File:** `src/utils/polls.js:50-51` (`getPollByMessage`); `src/dashboard.js:863-864` (Polls panel); `src/events/pollReactions.js` (silent outer `catch {}`)
- **What was wrong:** `polls.options` / `polls.votes` / `polls.final_counts` are JSON columns (`sql/premium.sql:198-201`); mysql2 returns them already parsed, so `JSON.parse()` threw on every read and the catches reset options to `[]` and votes to `{}`. In `pollReactions.js`, `idx >= poll.options.length` (`0 >= 0`) then rejected every vote before `saveVotes()`, and the outer `catch {}` swallowed everything silently. `/poll-results` and `/poll-end` always reported "No votes were cast", and the dashboard Polls panel showed nothing. Verified empirically (`JSON.parse([])` → "Unexpected end of JSON input") and against the repo's own 1.16.19 precedent.
- **Status:** fix built and pushed as **1.17.0** (commit `846dcb3`): `polls.js` `getPollByMessage` normalization, `dashboard.js` polls normalization, and logging in `pollReactions.js` instead of the silent catch. Not deployed yet at time of writing.
- **Still in 2.0.0 scope:** M-11 (poll vote read-modify-write race — becomes live once votes actually save). Note 1.17.1 (button voting for polls) is also being built; the M-11 atomicity fix applies to the button path too.

---

## Known leads — disposition

| Lead | Verdict |
|---|---|
| Discord 429 on a guild access check | **Mechanism CONFIRMED, occurrence UNCONFIRMED** — see H-13. Audit-log reads are uncached, duplicated across listeners (up to 4 fetches per self-deleted message), with a fixed 1.5 s retry and no 429 handling. No 429 in the repo's `logs/bot-errors.log`. Confirm from a production error-log entry naming `fetchAuditLogs` with a 429. |
| Concurrent same-minute backups clobber | **CONFIRMED** — see C-01. Minute-granularity filename, no lock. |
| Session-secret fallback `'dev-only-change-me'` logs NO warning | **CONFIRMED** — see M-03. The warning only fires for values containing `CHANGE_ME`; the fallback and the empty-string case are silent. |
| Error-log rows #222 / #262, "Unknown interaction" | **Mechanism CONFIRMED, exact trigger UNCONFIRMED** — see H-23. `eventHandler.js` has no try/catch around listeners; stale interactions in `ticketInteraction.js`, `heistInteraction.js`, or `blackjackInteraction.js` surface as unhandled rejections. Confirm with `SELECT message, stack FROM error_logs WHERE id IN (222, 262)`. |
| Server runs Node v20.5.1, engines wants >=22.22.2 | **CORRECTED — non-issue.** `package.json` actually says `"engines": { "node": ">=18.0.0" }`, which Node 20.5.1 satisfies. Grep for Node 22-only APIs (`Promise.withResolvers`, `Object/Map.groupBy`, `Array.fromAsync`, `node:sqlite`, global `WebSocket`, set operations, explicit resource management) found no hits. No Node-version risk. |

## Checked and clean (notable items)

These were examined against the code and found sound — no finding filed:

- **SQL injection:** every query in the audited surface is parameterized (`?` placeholders, including `LIMIT ?`); the only interpolated identifiers are hardcoded literals (`featureToggles.js` table/column names, `database.js:175` migration ALTER from the hardcoded `MISSING_COLUMNS` constant). `sanitizeParams` coerces `undefined` → `NULL` at the single choke point. No `eval`/`exec`/`spawn` outside `eval.js` itself.
- **Owner commands:** `isOwner()` is fail-closed when `ownerId` is unset; `/eval` is owner-only with no bypass via DM/other guild (the id comes from Discord's signed interaction payload); `/reload`'s path traversal is blocked by the loaded-command gate. The checked-out `config.json` has `"ownerId": ""`, which makes every owner command correctly refuse everyone rather than fail open.
- **Trade swap atomicity:** `src/utils/trading.js:executeTrade` runs the whole swap in one `db.withTransaction`, re-validates both sides under `SELECT ... FOR UPDATE`, and only flips the trade to `completed` if every leg succeeds. (Unreachable only because of H-04.)
- **Casino payout maths / blackjack hand logic / lottery pure helpers / robbery bounds / streak math:** verified correct (see the per-area reports in `/tmp/audit/`).
- **Automod detectors:** spam triggers on the Nth message in the window (`>=`, current message included) — no off-by-one; duplicate detection counts consistently; caps/mention/link counters correct; banned-word matching is word-boundaried and regex-escaped. Admins are never automodded; exempt roles/channels bypass all checks; spam/duplicate windows reset to one action per burst.
- **Antinuke guards that do work:** never acts on guild owner or the bot itself; checks `bannable`/`kickable`/removable roles before acting; `lockdown` excludes `@everyone`; failures are logged, not thrown.
- **Tempban lifecycle / lockdown restore / purge filter / ghost ping / snipe storage / member logging / modmail channel privacy / verification captcha:** verified sound (see `/tmp/audit/moderation.md`).
- **EJS XSS:** all unescaped output (`<%-`) in the views is `include()` of partials only. All user-controlled values use `<%=`, which EJS escapes. Client-side rendering escapes too. Ticket transcripts are served raw, but `src/utils/transcript.js:9-10,47` HTML-escapes message content before writing the file.
- **Per-guild dashboard auth / IDOR:** every `/api/guilds/:id/…` and `/guilds/:id/…` route goes through `requireAuth` + `requireGuildAccess`, and mutating routes scope their SQL by `guild_id`. No route was found acting on a guild id taken from the body instead of the URL (except the staff-global ones, which are intentionally global — see M-19/H-19).
- **Local accounts:** scrypt with per-user salt + `timingSafeEqual`, generic login error, dummy-hash verify for unknown users, 5-failure/15-min lockout, session regeneration on login, last-admin demote/disable/delete guards, self-disable/self-delete guards.
- **Session handling / secret handling in logs / setup token / avatar upload / restore-db script:** verified sound (see `/tmp/audit/dashboard.md` and `/tmp/audit/core-runtime.md`). `errorLogger` redacts configured secret values and secret-shaped patterns at two layers.
- **Log-channels seed mapping (1.16.20):** verified correct — `member` ← `logging_settings`, `message` ← premium `modlog_channel_id`, `moderation` ← general log channel, `ticket`/`invite`/`antinuke`/`automod` ← their legacy columns. Per-type `''` (off) never falls back to master.
- **Music join failure handling:** thorough — Connect+Speak checked before joining, 10 s Ready timeout with queue destroy, close-code diagnostics, no phantom "Now playing" on failed joins, queue destroyed on loud disconnect.
- **DJ-mode logic / voice XP anti-farm rules / giveaway weighted draw / suggestion votes / reaction-role checks / custom-command mass-ping protection / starboard race-safety / streamers unique key / temp-role expiry checker:** verified sound (see `/tmp/audit/features.md`).
- **Sharding / deploy / config validation / migrations / transactions / health endpoint:** verified sound (see `/tmp/audit/core-runtime.md`). `ShardingManager` defaults `respawn: true`; `withTransaction()` begins/commits/rolls back correctly and releases the connection in `finally`; `runMigrations()` checks `INFORMATION_SCHEMA` before each ALTER.
- **JSON handling already correct in three places** — the pattern the H-01 fix should copy: `src/utils/translate.js:103-138` (`normalizeChannels`), `src/utils/guildSettings.js:160,223,234`, `src/utils/tickets.js:81` (`normalizePingRoleIds`).

## Suggested 2.0.0 order of work

1. **C-01 + M-18** (backup integrity) — the only Critical; cheap, and the current backups may already be corrupt.
2. **H-01** (shared JSON-column helper, all sites) + **H-18** (ping-roles form) + **M-11** (poll vote race, before 1.17.1 button voting lands) — the JSON class, one fix pattern.
3. **H-06/H-07/H-08 + M-06/M-08** (atomic money/XP writes; `queryDetailed` at write sites) — the money correctness cluster.
4. **H-15/H-19/M-19/M-15/M-16** (dashboard auth hardening: setup bypass, backup downloads, purge/restore gating, OAuth state, CSRF) — the security cluster.
5. **H-09/H-10/H-11/H-12** (antinuke + moderation hierarchy + verification) — the moderation-safety cluster.
6. **H-02/H-03/M-02/M-05** (scheduler/error-logger/startup reliability) + the remaining Medium/Low items.

---

*Per-area working notes (not committed, for reference): `/tmp/audit/core-runtime.md`, `/tmp/audit/tickets-economy.md`, `/tmp/audit/dashboard.md`, `/tmp/audit/moderation.md`, `/tmp/audit/features.md`, `/tmp/audit/poll-lead.md`.*
