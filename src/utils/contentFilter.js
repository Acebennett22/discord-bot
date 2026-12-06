// Content filter (1.14.5): per-entry blocked words AND harmful-link
// domains, each with its own action and severity level. This merges the
// old flat banned-words list's job into something finer: a slur can be
// delete + timeout at high severity while a mild word is delete-only,
// and a scam domain can be blocked even when plain links are allowed.
// No default word list ships with the bot — every server defines its own
// entries (a hardcoded slur list in the repo would be wrong for every
// community). Enforcement runs inside automod.handleMessage, after the
// spam detectors and before the legacy banned-words check.
const db = require('./database');

const ACTIONS = ['delete', 'warn', 'timeout', 'delete_warn', 'delete_timeout'];
const SEVERITIES = ['low', 'medium', 'high'];

// L-21: 60 s cache for the per-guild rules, same TTL/invalidation pattern
// as guildSettings.js — automod.handleMessage used to query
// content_filter_rules on every message.
const rulesCache = new Map(); // guildId -> { rules, at }
const RULES_CACHE_TTL_MS = 60_000;

function invalidateRules(guildId) { rulesCache.delete(guildId); }
function resetRulesCache() { rulesCache.clear(); }

async function getRules(guildId) {
  const hit = rulesCache.get(guildId);
  if (hit && Date.now() - hit.at < RULES_CACHE_TTL_MS) return hit.rules;
  if (!db.isEnabled()) return [];
  const rules = (await db.query('SELECT * FROM content_filter_rules WHERE guild_id = ? ORDER BY type, severity, value', [guildId])) || [];
  rulesCache.set(guildId, { rules, at: Date.now() });
  return rules;
}

// Word-boundary match, same as the legacy banned-words check, so "class"
// doesn't trip on "ass".
function wordHit(content, value) {
  const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(String(content || ''));
}

// Domain hit: any http(s) link in the message whose hostname is the
// blocked domain or a subdomain of it.
function domainHit(content, value) {
  const domain = String(value).trim().toLowerCase();
  const urls = String(content || '').match(/https?:\/\/[^\s/]+/gi) || [];
  for (const url of urls) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host === domain || host.endsWith(`.${domain}`)) return host;
    } catch {}
  }
  return null;
}

// First matching rule, words checked before domains. Returns
// { rule, matched } or null.
function findHit(content, rules) {
  for (const rule of rules) {
    if (rule.type === 'word' && wordHit(content, rule.value)) return { rule, matched: rule.value };
  }
  for (const rule of rules) {
    if (rule.type === 'domain') {
      const host = domainHit(content, rule.value);
      if (host) return { rule, matched: host };
    }
  }
  return null;
}

module.exports = { ACTIONS, SEVERITIES, getRules, wordHit, domainHit, findHit, invalidateRules, resetRulesCache };
