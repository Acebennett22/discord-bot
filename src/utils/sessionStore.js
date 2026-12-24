// Persistent dashboard login sessions (1.15.4; pool-backed store 2.2.33).
//
// express-session's default MemoryStore keeps sessions in process memory, so
// every dashboard restart logged everyone out. This module returns a store
// that lazily picks its backend on first use:
//   - MySQL (`sessions` table, auto-created, same schema the old
//     express-mysql-session package used, so existing logins survive the
//     swap) via the bot's existing mysql2 pool when the database is up.
//   - MemoryStore with a one-time console warning when MySQL is unavailable
//     — the dashboard still boots, sessions just don't persist.
//
// express-mysql-session was dropped in 2.2.33: unmaintained since 2024-07
// and it pinned a nested mysql2 with high-severity advisories. This store
// is ~80 lines over db.queryDetailed instead.
//
// The choice is made once per process. Dashboard startup awaits
// db.initDatabase() before listen, so by the time any request arrives
// db.isEnabled() reflects reality.
const session = require('express-session');
// database required lazily so unit tests can inject a fake query fn
const getDb = () => require('./database');

const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

// Same DDL express-mysql-session created, so pre-2.2.33 rows keep working.
const SESSIONS_CREATE = `CREATE TABLE IF NOT EXISTS sessions (
  session_id varchar(128) COLLATE utf8mb4_bin NOT NULL,
  expires int(11) unsigned NOT NULL,
  data mediumtext COLLATE utf8mb4_bin,
  PRIMARY KEY (session_id)
) ENGINE=InnoDB`;

function expirySeconds(sess) {
  const maxAge = sess?.cookie?.maxAge;
  const ms = typeof maxAge === 'number' && maxAge > 0 ? maxAge : SESSION_MAX_AGE_MS;
  return Math.floor((Date.now() + ms) / 1000);
}

// Minimal express-session Store over the bot's mysql2 pool.
// `query` is injectable for tests: (sql, params) => Promise<{rows, error}>.
class MysqlSessionStore extends session.Store {
  constructor(query = (...a) => getDb().queryDetailed(...a)) {
    super();
    this._query = query;
    this._ready = null;
    // Hourly sweep of expired rows; unref so it never holds the process open.
    this._sweep = setInterval(() => { this._cleanup().catch(() => {}); }, 60 * 60_000);
    this._sweep.unref?.();
  }

  async _ensureTable() {
    if (!this._ready) {
      this._ready = (async () => {
        const { error } = await this._query(SESSIONS_CREATE, []);
        if (error) throw new Error(error.message || 'sessions table create failed');
        await this._cleanup();
      })();
      // Allow a retry on next use if creation failed.
      this._ready.catch(() => { this._ready = null; });
    }
    return this._ready;
  }

  async _cleanup() {
    await this._query('DELETE FROM sessions WHERE expires < ?', [Math.floor(Date.now() / 1000)]);
  }

  async _run(sql, params) {
    await this._ensureTable();
    const { rows, error } = await this._query(sql, params);
    if (error) throw new Error(error.message || 'session query failed');
    return rows;
  }

  get(sid, cb) {
    this._run('SELECT data FROM sessions WHERE session_id = ? AND expires >= ?', [sid, Math.floor(Date.now() / 1000)])
      .then((rows) => {
        if (!rows?.length) return cb(null, null);
        try { cb(null, JSON.parse(rows[0].data)); } catch { cb(null, null); }
      })
      .catch(cb);
  }

  set(sid, sess, cb = () => {}) {
    this._run(
      'INSERT INTO sessions (session_id, expires, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE expires = VALUES(expires), data = VALUES(data)',
      [sid, expirySeconds(sess), JSON.stringify(sess)],
    ).then(() => cb(null)).catch(cb);
  }

  touch(sid, sess, cb = () => {}) {
    this._run('UPDATE sessions SET expires = ? WHERE session_id = ?', [expirySeconds(sess), sid])
      .then(() => cb(null)).catch(cb);
  }

  destroy(sid, cb = () => {}) {
    this._run('DELETE FROM sessions WHERE session_id = ?', [sid])
      .then(() => cb(null)).catch(cb);
  }

  all(cb) {
    this._run('SELECT session_id, data FROM sessions WHERE expires >= ?', [Math.floor(Date.now() / 1000)])
      .then((rows) => {
        const out = {};
        for (const row of rows || []) {
          try { out[row.session_id] = JSON.parse(row.data); } catch { /* skip corrupt */ }
        }
        cb(null, out);
      })
      .catch(cb);
  }

  clear(cb = () => {}) {
    this._run('DELETE FROM sessions', []).then(() => cb(null)).catch(cb);
  }

  length(cb) {
    this._run('SELECT COUNT(*) AS n FROM sessions WHERE expires >= ?', [Math.floor(Date.now() / 1000)])
      .then((rows) => cb(null, rows?.[0]?.n ?? 0))
      .catch(cb);
  }
}

function createSessionStore() {
  class DelegatingStore extends session.Store {
    constructor() {
      super();
      this._backendPromise = null;
    }

    _backend() {
      if (!this._backendPromise) {
        this._backendPromise = (async () => {
          if (getDb().isEnabled()) {
            try {
              const store = new MysqlSessionStore();
              await store._ensureTable();
              console.log('[dashboard] Login sessions stored in MySQL (survive restarts, 30-day cookie).');
              return store;
            } catch (err) {
              console.warn('[dashboard] MySQL session store unavailable — falling back to MemoryStore; logins will not survive a dashboard restart:', err.message);
            }
          } else {
            console.warn('[dashboard] MySQL unavailable — login sessions use MemoryStore and will not survive a dashboard restart.');
          }
          return new session.MemoryStore();
        })();
      }
      return this._backendPromise;
    }

    _delegate(method, args, callback) {
      const cb = typeof callback === 'function' ? callback : () => {};
      this._backend().then(
        (store) => store[method](...args, cb),
        (err) => cb(err),
      );
    }

    get(sid, cb) { this._delegate('get', [sid], cb); }
    set(sid, sess, cb) { this._delegate('set', [sid, sess], cb); }
    touch(sid, sess, cb) { this._delegate('touch', [sid, sess], cb); }
    destroy(sid, cb) { this._delegate('destroy', [sid], cb); }
    all(cb) { this._delegate('all', [], cb); }
    clear(cb) { this._delegate('clear', [], cb); }
    length(cb) { this._delegate('length', [], cb); }
  }

  return new DelegatingStore();
}

module.exports = { createSessionStore, MysqlSessionStore, SESSION_MAX_AGE_MS };
