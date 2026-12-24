// IPv4-first DNS (1.15.21): this box has broken IPv6 DNS — `curl -6`
// fails with exit 6 (could not resolve host) while `curl -4` works. Node's
// default DNS order is `verbatim` (OS order), so a Discord voice endpoint
// that resolves IPv6-first hands the voice WebSocket an unreachable IPv6
// address and the join dies (connecting -> signalling, 10s timeout). Forcing
// IPv4-first keeps every lookup on the working stack. Must run before any
// other require that could trigger a DNS lookup.
require('node:dns').setDefaultResultOrder('ipv4first');

// Entry point — Ace's multi-file Discord bot (discord.js v14, CommonJS).
// Config lives in config.json at the project root (see config.example.json).
const { Client, Collection, Events, GatewayIntentBits, Partials } = require('discord.js');
const config = require('./src/utils/config');
const db = require('./src/utils/database');
const { loadCommands } = require('./src/handlers/commandHandler');
const { loadEvents } = require('./src/handlers/eventHandler');
const errorLogger = require('./src/utils/errorLogger');
const { startHealthServer, healthPort } = require('./src/utils/healthServer');
const { startHealthAlerts } = require('./src/utils/healthAlerts');

// 2.0.0 (M-05) — BEHAVIOUR CHANGE: the global crash handlers used to only
// log and leave the process running half-dead (which also defeated the
// ShardingManager's respawn, since respawn only happens when a shard
// process *exits*). Node convention now: log, then exit(1) so the shard
// manager respawns a clean shard. The exit is forced after 2s even if the
// error-log write stalls, so a wedged DB can never pin the process.
function crashAndExit(kind, err) {
  const contextType = kind === 'Uncaught exception' ? 'uncaughtException' : 'unhandledRejection';
  errorLogger.log({ level: 'error', message: `${kind}: ${err?.message || err}`, stack: err?.stack, context: { type: contextType } })
    .catch(() => {})
    .finally(() => process.exit(1));
  setTimeout(() => process.exit(1), 2000).unref();
}
process.on('unhandledRejection', (err) => crashAndExit('Unhandled rejection', err));
process.on('uncaughtException', (err) => crashAndExit('Uncaught exception', err));

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildInvites, // invite tracker create/delete events (3.2.0: was missing)
  ],
  // Partials let reaction handlers (starboard, polls) work on messages
  // sent before the bot started / not in cache.
  partials: [Partials.Message, Partials.Reaction, Partials.User, Partials.Channel],
});

client.setMaxListeners(30); // many feature modules listen to the same events
client.commands = new Collection();
client.config = config;

loadCommands(client);
loadEvents(client);

// Health/uptime alerts (3.1.0): DM the owner on a gateway disconnect or
// error-rate spike that outlasts its grace window, plus one recovery DM.
// Started before login so early disconnects are tracked (the startup
// grace keeps deploy churn silent); shard-process death is watched by
// the shard manager, since a dead worker cannot DM anyone.
startHealthAlerts(client);

// MySQL is optional: initDatabase() warns and returns false if it is
// unconfigured/unreachable — the bot keeps running without logging/stats.
// 2.0.0 (L-01): awaited before login — the self-heal migrations inside
// initDatabase() used to race the first commands.
(async () => {
  await db.initDatabase();
  client.login(config.token).catch((err) => {
    errorLogger.log({ level: 'error', message: `Login failed: ${err.message}`, stack: err.stack, context: { type: 'login' } });
    console.error('[login] Failed to log in. Check the token in config.json:', err.message);
    process.exit(1);
  });
})();

client.once(Events.ClientReady, () => {
  if (client.shard?.ids?.length) errorLogger.setShardId(client.shard.ids[0]);
});

// Health endpoint (1.16.5): localhost-only, so the dashboard status page can
// tell whether the bot is online. Only in the unsharded path — under
// `npm start` the ShardingManager owns the endpoint and each shard worker
// has client.shard set, so workers never try to bind the same port.
if (!client.shard) {
  startHealthServer({
    port: healthPort(config),
    getStatus: () => ({
      shards: [{ id: 0, ready: client.isReady() }],
      guilds: client.guilds.cache.size,
      // M-02: DB health (enabled, failure count, last error) so the
      // dashboard can show a degraded database instead of it going
      // silently invisible after the first failure.
      dbHealth: db.getHealth(),
    }),
  });
}

