// Shared "who did it" resolver (1.16.4): names the executor of a guild
// audit-log entry, for the member log and the message-delete log.
//
// Why a shared helper with a retry: the gateway event that triggers a log
// post (GuildMemberUpdate, MessageDelete, ...) can fire BEFORE Discord
// has written the matching audit-log entry, so a single immediate fetch
// finds nothing and the log reads "unknown" even though the entry exists
// a moment later — that is what happened to the bot's own autorole
// (1:27 PM join, 1:28 PM "Roles changed" with By: unknown; the two
// roles were added in one roles.add() by the bot itself, so the audit
// entry's executor IS the bot, it just was not written yet when the
// handler fetched). Fetching twice — once now, once ~1.5s later —
// closes that race. Entries come back newest-first, so .find still
// picks the newest match; the freshness window is 30s to cover the
// retry plus Discord's own write delay.
//
// Same contract as the old local helper in memberLogEvents.js (1.16.1):
// needs View Audit Log, matches an entry for the target, falls back to
// 'unknown' when there is no match, no permission, or the fetch fails,
// and never throws, so a failed lookup never breaks the log post.
// `extraMatch` is an optional extra predicate on the entry (e.g. the
// deleted message's channel for a MessageDelete entry).
//
// 2.0.0 (H-13): audit-log reads are the rate-limit hotspot — one
// self-deleted message used to cost 4 fetchAuditLogs calls, one member
// update 4, one kick 3, with a fixed 1.5s retry and no 429 handling.
// Now: (a) fetches are coalesced — concurrent callers for the same
// guild+type within AUDIT_CACHE_TTL_MS share one in-flight fetch, so
// every listener handling the same gateway event reads once; (b) the
// retry is skipped when the caller says the event type cannot have an
// entry (skipRetryWhenEmpty — e.g. a self-delete never writes a
// MessageDelete entry, so retrying only burns calls); (c) a 429 honours
// Discord's retry_after instead of the fixed delay; (d) callers post
// the log with 'unknown' first and edit it if the retry resolves (see
// messageLog.js / memberLogEvents.js), so the log post never blocks on
// the lookup.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const AUDIT_CACHE_TTL_MS = 3000; // one gateway event's listeners share a fetch
const MAX_429_WAIT_MS = 30_000;
const auditCache = new Map(); // `${guildId}:${type}:${limit}` -> { at, promise }

// One fetchAuditLogs per guild+type per short window, shared by every
// listener handling the same gateway event. A rejected fetch is not
// cached (it would poison the window). forceRefresh bypasses the cache —
// used by resolveActor's retry, which needs a genuinely fresh read
// because the entry may have been written since the first fetch.
async function fetchAuditLogsCached(guild, type, limit = 5, { forceRefresh = false } = {}) {
  const key = `${guild.id}:${type}:${limit}`;
  const hit = auditCache.get(key);
  if (!forceRefresh && hit && Date.now() - hit.at < AUDIT_CACHE_TTL_MS) return hit.promise;
  const promise = guild.fetchAuditLogs({ type, limit });
  auditCache.set(key, { at: Date.now(), promise });
  promise.catch(() => {
    if (auditCache.get(key)?.promise === promise) auditCache.delete(key);
  });
  return promise;
}

// How long Discord told us to wait after a 429, in ms, or null when the
// error is not a rate limit. discord.js RateLimitError.retryAfter is in
// milliseconds (the Retry-After header in seconds x 1000); a raw
// DiscordAPIError 429 carries rawError.retry_after in seconds.
function rateLimitDelayMs(err) {
  if (!err) return null;
  if (err.status !== 429 && err.code !== 429) return null;
  if (typeof err.retryAfter === 'number' && Number.isFinite(err.retryAfter)) return err.retryAfter;
  const raw = err.rawError?.retry_after ?? err.retry_after;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw * 1000;
  return 5000; // 429 with no usable retry_after — back off a little anyway
}

// Fetch with 429 handling: wait out Discord's retry_after (capped), then
// retry once with a fresh read. Any other failure rethrows.
async function fetchAuditLogsRateLimited(guild, type, limit, forceRefresh) {
  try {
    return await fetchAuditLogsCached(guild, type, limit, { forceRefresh });
  } catch (err) {
    const waitMs = rateLimitDelayMs(err);
    if (waitMs == null) throw err;
    await sleep(Math.min(waitMs, MAX_429_WAIT_MS));
    return fetchAuditLogsCached(guild, type, limit, { forceRefresh: true });
  }
}

async function resolveActor(guild, auditType, targetId, options = {}) {
  const {
    limit = 5,
    freshnessMs = 30_000,
    retryDelayMs = 1500,
    extraMatch = null,
    // When true, a first fetch that succeeded but found nothing is final
    // — no retry. Use only when the event type cannot have an entry for
    // this case (e.g. a self-delete never writes a MessageDelete entry),
    // so the common no-entry case costs one fetch instead of two.
    skipRetryWhenEmpty = false,
  } = options;
  try {
    if (!guild.members.me?.permissions?.has('ViewAuditLog')) return 'unknown';
    for (let attempt = 0; attempt < 2; attempt++) {
      const logs = await fetchAuditLogsRateLimited(guild, auditType, limit, attempt > 0);
      const entry = logs.entries.find((e) =>
        e.target?.id === targetId
        && Date.now() - e.createdAt.getTime() < freshnessMs
        && (!extraMatch || extraMatch(e)));
      if (entry?.executor) return `${entry.executor.tag} (<@${entry.executor.id}>)`;
      if (attempt === 0) {
        if (skipRetryWhenEmpty) return 'unknown';
        await sleep(retryDelayMs);
      }
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

module.exports = { resolveActor, fetchAuditLogsCached, rateLimitDelayMs, AUDIT_CACHE_TTL_MS };
