// Shared startup guard (was copy-pasted in events/ready.js and
// events/premiumReady.js, differing only in the log prefix): each
// starter runs in its own try/catch — one failing subsystem must not
// skip the remaining starters or reject the whole ClientReady handler.
// Usage: const safeStart = makeSafeStart('ready');
function makeSafeStart(label) {
  return function safeStart(name, fn) {
    try {
      const result = fn();
      if (result && typeof result.catch === 'function') {
        result.catch((err) => console.error(`[${label}] ${name} failed:`, err?.message || err));
      }
    } catch (err) {
      console.error(`[${label}] ${name} failed:`, err?.message || err);
    }
  };
}

module.exports = { makeSafeStart };
