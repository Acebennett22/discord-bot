// Donations (3.1.1): one config-driven link, `donateUrl` in
// config.json (e.g. a Ko-fi / PayPal / Cash App page). Empty or
// invalid = donations are not set up yet: the dashboard /donate page
// and /utility donate say so plainly and never render a broken link.
// Pure helpers only — callers pass config.donateUrl in.

const DONATE_BLURB = 'Oracle Raven runs on a server that costs real money every month — hosting, electricity, and the time it takes to keep every feature working. Donations go straight toward keeping the bot online and improving it. Every bit helps, and thank you for even considering it.';

// A usable donate URL is an absolute http(s) URL. Anything else
// (empty, placeholder text, a bare domain, javascript:…) reads as
// "not set up" rather than becoming a broken or unsafe link.
function normalizeDonateUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return '';
    return raw;
  } catch {
    return '';
  }
}

function donateState(value) {
  const url = normalizeDonateUrl(value);
  return { configured: Boolean(url), url };
}

module.exports = { DONATE_BLURB, normalizeDonateUrl, donateState };
