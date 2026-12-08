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
//
// 2.0.9 adds the same viewer-local rendering for server timestamps that
// are not Discord markdown: elements with [data-unix-ts] carry a Unix
// epoch in the attribute and a short UTC fallback as their text content
// (the Transcripts tab's Closed at column). The script replaces the
// fallback with the viewer's local short date/time; if the script never
// runs, the compact UTC text still reads fine — unlike the raw
// `Date.toString()` the column used to show.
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

  // Short viewer-local date/time ("Dec 8, 2026, 10:23 AM") for
  // `[data-unix-ts]` elements (2.0.9, Transcripts tab Closed at). The
  // attribute holds Unix seconds; the element's existing text is a short
  // UTC fallback that stays put when the value is missing or invalid, so
  // a bad value degrades to readable UTC instead of a blank cell.
  // Idempotent: re-rendering the same epoch produces the same text.
  function formatShort(date) {
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
  }

  function renderUnixTimestamps(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-unix-ts]').forEach((el) => {
      const unix = Number(el.getAttribute('data-unix-ts'));
      if (!Number.isFinite(unix) || unix <= 0) return;
      const date = new Date(unix * 1000);
      if (Number.isNaN(date.getTime())) return;
      el.textContent = formatShort(date);
    });
  }

  window.AceBot = window.AceBot || {};
  window.AceBot.formatDiscordTimestamp = formatDiscordTimestamp;
  window.AceBot.renderTimestampMarkdown = renderTimestampMarkdown;
  window.AceBot.renderUnixTimestamps = renderUnixTimestamps;

  // Self-run (2.0.6): render on DOMContentLoaded so the conversion does
  // not depend on the settings page's init path reaching the call — a
  // stale cached settings.js (or an init that bails early) used to leave
  // the raw `<t:...>` text in place with no error. Deferred scripts run
  // after parsing, so the DOM is ready when this executes; the
  // readyState check covers a late (non-deferred) load. Idempotent — a
  // second run finds no `<t:...>` left to convert — so the call in
  // settings.js is harmless duplication; either call alone is enough.
  if (typeof document !== 'undefined') {
    const renderAll = () => { renderTimestampMarkdown(document); renderUnixTimestamps(document); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderAll);
    else renderAll();
  }
})();
