// Discord timestamp markdown -> readable local time (2.0.5).
// Timestamp polls (options pasted from tools like sesh.fyi/timestamp) store
// options as raw `<t:1765413600:F>` markdown. Discord renders that natively
// in the embed, but the dashboard Polls tab showed the literal `<t:...>`
// text. This renders it in the browser instead, so each viewer sees their
// own local timezone — the per-viewer timezone problem that blocked doing
// this on Discord button labels (plain text, one label for everyone) does
// not apply here. Conversion runs on text content only, so no markup can be
// injected through a poll option or question.
// Loaded after /app.js (defer order: head scripts run first), so attaching
// to window.AceBot here is safe.
(function () {
  'use strict';

  // `<t:unix>` or `<t:unix:format>`; format is one of t T d D f F R.
  // Anything else (bad suffix, non-numeric) is not a timestamp and is
  // left untouched. No suffix defaults to f, same as Discord.
  const TIMESTAMP_RE = /<t:(\d+)(?::([tTdDfFR]))?>/g;

  function formatTime(date, style) {
    switch (style) {
      case 't': return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
      case 'T': return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(date);
      case 'd': return new Intl.DateTimeFormat(undefined, { month: '2-digit', day: '2-digit', year: 'numeric' }).format(date);
      case 'D': return new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' }).format(date);
      case 'F': return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
      case 'R': return formatRelative(date);
      case 'f':
      default: return new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
    }
  }

  // Relative time ("in 2 hours", "3 days ago"), largest fitting unit.
  function formatRelative(date) {
    const diffSec = Math.round((date.getTime() - Date.now()) / 1000);
    const abs = Math.abs(diffSec);
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
    if (abs < 60) return rtf.format(diffSec, 'second');
    if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
    if (abs < 604800) return rtf.format(Math.round(diffSec / 86400), 'day');
    if (abs < 2592000) return rtf.format(Math.round(diffSec / 604800), 'week');
    if (abs < 31536000) return rtf.format(Math.round(diffSec / 2592000), 'month');
    return rtf.format(Math.round(diffSec / 31536000), 'year');
  }

  // Pure: replace every `<t:...>` in a string with its readable time.
  function formatDiscordTimestamp(text) {
    return String(text ?? '').replace(TIMESTAMP_RE, (match, unix, style) => {
      const date = new Date(Number(unix) * 1000);
      if (Number.isNaN(date.getTime())) return match;
      return formatTime(date, style || 'f');
    });
  }

  // Render every `[data-tsmd]` element under root (poll questions and
  // options on the Polls tab). Idempotent: once converted, no `<t:...>`
  // remains to convert again.
  function renderTimestampMarkdown(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-tsmd]').forEach((el) => {
      const text = el.textContent || '';
      if (!text.includes('<t:')) return;
      const rendered = formatDiscordTimestamp(text);
      if (rendered !== text) el.textContent = rendered;
    });
  }

  window.AceBot = window.AceBot || {};
  window.AceBot.formatDiscordTimestamp = formatDiscordTimestamp;
  window.AceBot.renderTimestampMarkdown = renderTimestampMarkdown;

  // Self-run (2.0.6): render on DOMContentLoaded so the conversion does
  // not depend on the settings page's init path reaching the call — a
  // stale cached settings.js (or an init that bails early) used to leave
  // the raw `<t:...>` text in place with no error. Deferred scripts run
  // after parsing, so the DOM is ready when this executes; the
  // readyState check covers a late (non-deferred) load. Idempotent — a
  // second run finds no `<t:...>` left to convert — so the call in
  // settings.js is harmless duplication; either call alone is enough.
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => renderTimestampMarkdown(document));
    else renderTimestampMarkdown(document);
  }
})();
