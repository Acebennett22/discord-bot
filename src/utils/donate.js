// Donations (3.1.1, default link 3.1.2): one link for the dashboard
// /donate page and /utility donate. `donateUrl` in config.json
// (e.g. a Ko-fi / PayPal / Cash App page) overrides it; unset, empty,
// or invalid falls back to the Blairsville Network Solutions donate
// page, so the button always works and never renders a broken link.
// Pure helpers only — callers pass config.donateUrl in.

const DEFAULT_DONATE_URL = 'https://blairsvillenetworksolutions.xyz/donate';

const DONATE_BLURB = 'Oracle Raven runs on a server that costs real money every month — hosting, electricity, and the time it takes to keep every feature working. Donations go straight toward keeping the bot online and improving it. Every bit helps, and thank you for even considering it.';

// A usable donate URL is an absolute http(s) URL. Anything else
// (empty, placeholder text, a bare domain, javascript:…) reads as
// "not configured" and falls back to the default rather than
// becoming a broken or unsafe link.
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
  const override = normalizeDonateUrl(value);
  return { configured: true, url: override || DEFAULT_DONATE_URL, isDefault: !override };
}

module.exports = { DEFAULT_DONATE_URL, DONATE_BLURB, normalizeDonateUrl, donateState };
