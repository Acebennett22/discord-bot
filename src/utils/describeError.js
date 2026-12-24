// One-line, diagnosable description of a thrown value for error_logs.
//
// err.message alone is often useless in Staff Errors — libraries throw
// bare "failed" / "Unknown error" with the real detail in err.name,
// err.code (Discord API 50035, voice close codes, ECONNRESET...), or
// err.cause. Dec 24 music rows read "...command: failed" with nothing
// actionable; this keeps name + code + message + cause chain in the
// message column so the row is diagnosable without opening the stack.
function describeError(err, depth = 0) {
  if (err === null || err === undefined) return 'Unknown error';
  if (typeof err !== 'object') return String(err);
  const name = err.name && err.name !== 'Error' ? err.name : null;
  const code = err.code !== undefined && err.code !== null && err.code !== ''
    ? `[${err.code}]` : null;
  const message = err.message ? String(err.message) : '';
  const head = [name, code].filter(Boolean).join(' ');
  let out = head && message ? `${head}: ${message}` : (head || message || 'Unknown error');
  if (depth < 3 && err.cause && err.cause !== err) {
    out += ` (cause: ${describeError(err.cause, depth + 1)})`;
  }
  return out;
}

module.exports = { describeError };
